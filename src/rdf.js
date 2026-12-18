// Vocabulary, Turtle builders, queries and parsing. Nothing here needs a login, so `npm test` runs it in Node.
// ponytail: this file, solid.js, feed.js and social-ui.js are copied unchanged between
// solid-bird and solid-ping-pong. Extract an npm package if a third app shows up.
import { Parser, Store } from 'n3';

export const NS = {
  as: 'https://www.w3.org/ns/activitystreams#',
  foaf: 'http://xmlns.com/foaf/0.1/',
  ldp: 'http://www.w3.org/ns/ldp#',
  solid: 'http://www.w3.org/ns/solid/terms#',
  pim: 'http://www.w3.org/ns/pim/space#',
  vcard: 'http://www.w3.org/2006/vcard/ns#',
  acl: 'http://www.w3.org/ns/auth/acl#',
  xsd: 'http://www.w3.org/2001/XMLSchema#',
  rdf: 'http://www.w3.org/1999/02/22-rdf-syntax-ns#',
};

const PREFIXES = Object.entries(NS).map(([p, iri]) => `@prefix ${p}: <${iri}> .`).join('\n');
const SPARQL_PREFIXES = Object.entries(NS).map(([p, iri]) => `PREFIX ${p}: <${iri}>`).join('\n');

// Both apps know about both content types: bird shows videos, ping-pong shows notes.
export const APPS = [
  { id: 'note', cls: NS.as + 'Note', container: 'solid-bird/', doc: 'posts.ttl' },
  { id: 'video', cls: NS.as + 'Video', container: 'solid-ping-pong/', doc: 'videos.ttl' },
];
// Each app keeps 2 documents: friends only (app container ACL) and public (public/ has its own ACL).
export const appContainer = (storage, app, isPublic) => storage + app.container + (isPublic ? 'public/' : '');
export const appDoc = (storage, app, isPublic) => appContainer(storage, app, isPublic) + app.doc;
export const isPublicPost = (iri) => iri.includes('/public/');

// IRIs from other people's pods end up in SPARQL updates on my own profile. Without this
// check, an IRI containing ">" (Turtle allows it escaped as \u003E) could inject triples.
export function webIdIri(s) {
  if (!/^https?:\/\/[^\s<>"{}|\\^`]+$/.test(s)) throw new Error(`Not a valid WebID: ${s}`);
  return s;
}

// JSON string escapes are a subset of Turtle/SPARQL string escapes.
export const lit = (s) => JSON.stringify(String(s));
const now = () => `"${new Date().toISOString()}"^^xsd:dateTime`;

export const ttl = {
  // A follow request, POSTed into someone else's ldp:inbox.
  follow: (actor, object) => `${PREFIXES}
<> a as:Follow ;
  as:actor <${actor}> ;
  as:object <${object}> ;
  as:published ${now()} .
`,

  // Web Access Control document. `readers` get read access, `publicRead` lets anyone read,
  // `authenticatedAppend` lets any logged-in user POST into the container (inbox).
  acl: (resource, owner, { readers = [], publicRead = false, authenticatedAppend = false } = {}) => {
    const scope = resource.endsWith('/')
      ? `acl:accessTo <${resource}> ; acl:default <${resource}>`
      : `acl:accessTo <${resource}>`;
    let out = `${PREFIXES}
<#owner> a acl:Authorization ; acl:agent <${owner}> ; ${scope} ;
  acl:mode acl:Read, acl:Write, acl:Control .
`;
    if (readers.length) out += `<#followers> a acl:Authorization ; acl:agent ${readers.map((r) => `<${r}>`).join(', ')} ; ${scope} ;
  acl:mode acl:Read .
`;
    if (publicRead) out += `<#public> a acl:Authorization ; acl:agentClass foaf:Agent ; ${scope} ;
  acl:mode acl:Read .
`;
    if (authenticatedAppend) out += `<#append> a acl:Authorization ; acl:agentClass acl:AuthenticatedAgent ; acl:accessTo <${resource}> ;
  acl:mode acl:Append .
`;
    return out;
  },

  followers: () => `${PREFIXES}
<#group> a vcard:Group ; vcard:fn "People who may read my posts" .
`,

  empty: () => `${PREFIXES}\n`,

  insert: (triples) => `${SPARQL_PREFIXES}\nINSERT DATA {\n${triples}\n}`,

  registration: (typeIndex, id, cls, instance) =>
    `<${typeIndex}#${id}> a solid:TypeRegistration ; solid:forClass <${cls}> ; solid:instance <${instance}> .`,

  note: (iri, author, content) =>
    `<${iri}> a as:Note ; as:attributedTo <${author}> ; as:content ${lit(content)} ; as:published ${now()} .`,

  video: (iri, author, caption, mediaUrl, mediaType) =>
    `<${iri}> a as:Video ; as:attributedTo <${author}> ; as:name ${lit(caption)} ; as:url <${mediaUrl}> ; as:mediaType ${lit(mediaType)} ; as:published ${now()} .`,
};

const QUERY_PREFIXES = `PREFIX as: <${NS.as}>
PREFIX foaf: <${NS.foaf}>`;

export const queries = {
  // Notes and videos from me, everyone I foaf:know, and everyone they foaf:know (?via).
  // The second hop makes Comunica traverse into pods of people I have never linked to myself;
  // there it can only read public posts.
  feed: (webId) => `${QUERY_PREFIXES}
SELECT ?post ?type ?author ?via ?name ?content ?caption ?url ?published WHERE {
  { BIND(<${webId}> AS ?author) }
  UNION { <${webId}> foaf:knows ?author }
  UNION { <${webId}> foaf:knows ?via . ?via foaf:knows ?author }
  VALUES ?type { as:Note as:Video }
  ?post a ?type ;
    as:attributedTo ?author ;
    as:published ?published .
  OPTIONAL { ?post as:content ?content }
  OPTIONAL { ?post as:name ?caption }
  OPTIONAL { ?post as:url ?url }
  OPTIONAL { ?author foaf:name ?name }
}`,
  // Friends of friends, as suggestions.
  suggestions: (webId) => `${QUERY_PREFIXES}
SELECT ?person ?name ?via WHERE {
  <${webId}> foaf:knows ?via .
  ?via foaf:knows ?person .
  OPTIONAL { ?person foaf:name ?name }
}`,
};

// Rows arrive while the engine is still traversing; resolves once it is done.
export async function streamRows(engine, query, context, onRow) {
  const stream = await engine.queryBindings(query, context);
  stream.on('data', (b) => onRow(Object.fromEntries([...b].map(([k, v]) => [k.value, v.value]))));
  return new Promise((resolve, reject) => {
    stream.on('end', resolve);
    stream.on('error', reject);
  });
}

// Comunica follows every IRI in a matching triple, including vocabulary IRIs such as
// http://xmlns.com/foaf/0.1/name, whose servers are slow and make the feed wait. It also follows
// ldp:contains through friends' pods, which would download every video file. This fetch wrapper
// answers vocabulary IRIs right away and drops non-RDF responses as soon as their headers arrive.
const VOCABULARIES = Object.values(NS).map((iri) => iri.replace(/#$/, ''));
export const skipMedia = (fetchFn) => async (input, init) => {
  const url = typeof input === 'string' ? input : input.url;
  if (VOCABULARIES.some((v) => url.startsWith(v))) return new Response('', { status: 404, statusText: 'Vocabulary, skipped' });
  const res = await fetchFn(input, init);
  if (/^(video|audio|image)\/|octet-stream/.test(res.headers.get('content-type') || '')) {
    res.body?.cancel();
    return new Response('', { status: 415, statusText: 'Skipped media' });
  }
  return res;
};

export function parseTurtle(text, baseIRI) {
  const store = new Store();
  store.addQuads(new Parser({ baseIRI }).parse(text));
  return store;
}

export const values = (store, s, p) => store.getObjects(s, p, null).map((o) => o.value);
export const first = (store, s, p) => values(store, s, p)[0];
export const docOf = (iri) => iri.split('#')[0];

// Fallback display name: the pod name in https://server/alice/profile/card#me
export function handle(webId) {
  const u = new URL(webId);
  const seg = u.pathname.split('/').filter(Boolean)[0];
  return seg && seg !== 'profile' ? seg : u.hostname.split('.')[0];
}
