// Every read and write to a Solid pod lives in this file. There is no backend: the browser
// talks to the pods directly with the authenticated fetch from solid-client-authn.
import { getDefaultSession } from '@inrupt/solid-client-authn-browser';
import { NS, APPS, appContainer, appDoc, ttl, parseTurtle, values, first, docOf, webIdIri } from './rdf.js';

export const session = getDefaultSession();

// Write log shown in the "Pod log" view: proof that the data goes to the pod and nowhere else.
export const podLog = [];
let logListener = () => {};
export const onPodLog = (fn) => (logListener = fn);

async function request(method, url, { body, type, headers = {} } = {}) {
  if (type) headers['Content-Type'] = type;
  // no-store: a follow accepted a second ago must show up now, not after the browser cache expires.
  const res = await session.fetch(url, { method, body, headers, cache: 'no-store' });
  if (method !== 'GET' && method !== 'HEAD') {
    podLog.unshift({ method, url: res.headers.get('Location') || url, status: res.status, at: new Date() });
    logListener();
  }
  if (!res.ok && res.status !== 404) throw new Error(`${method} ${url} -> ${res.status}`);
  return res;
}

// GET a Turtle document. A missing document comes back as `null`.
export async function getDoc(url) {
  const res = await request('GET', url, { headers: { Accept: 'text/turtle' } });
  if (res.status === 404) return null;
  return parseTurtle(await res.text(), url);
}

const exists = async (url) => (await request('HEAD', url)).status !== 404;
const put = (url, body, type = 'text/turtle') => request('PUT', url, { body, type });
const patch = (url, triples) => request('PATCH', url, { body: ttl.insert(triples), type: 'application/sparql-update' });

// The server announces where the access control document of a resource lives in its Link header.
async function aclUrl(url) {
  const link = (await request('HEAD', url)).headers.get('Link') || '';
  const m = link.match(/<([^>]+)>;\s*rel="acl"/);
  return new URL(m ? m[1] : '.acl', url).href;
}
const setAcl = async (url, opts, owner) => put(await aclUrl(url), ttl.acl(url, owner, opts));

async function findStorage(webId) {
  for (let u = new URL('.', docOf(webId)); u.pathname !== '/'; u = new URL('..', u)) {
    const link = (await request('HEAD', u.href)).headers.get('Link') || '';
    if (link.includes(`${NS.pim}Storage`)) return u.href;
  }
  return new URL('/', webId).href;
}

export async function readProfile(webId) {
  const store = (await getDoc(docOf(webId))) || parseTurtle('', webId);
  return {
    webId,
    name: first(store, webId, NS.foaf + 'name') || first(store, webId, NS.vcard + 'fn'),
    inbox: first(store, webId, NS.ldp + 'inbox'),
    knows: values(store, webId, NS.foaf + 'knows'),
    storage: first(store, webId, NS.pim + 'storage'),
    typeIndex: first(store, webId, NS.solid + 'publicTypeIndex'),
  };
}

// Runs on every login. Creates whatever is missing, so a fresh pod works with both apps:
//   profile/card                  + ldp:inbox, solid:publicTypeIndex
//   inbox/                        follow requests (any logged-in user may append)
//   settings/publicTypeIndex.ttl  where to find notes and videos (public)
//   social/followers.ttl          who accepted follow requests (public)
//   solid-bird/posts.ttl          notes, readable by followers
//   solid-bird/public/posts.ttl   notes, readable by everyone
//   solid-ping-pong/videos.ttl    videos, readable by followers
//   solid-ping-pong/public/...    videos, readable by everyone
export async function setupPod(webId) {
  const me = await readProfile(webId);
  me.storage ||= await findStorage(webId);
  const profileAdds = [];

  if (!me.inbox) {
    me.inbox = me.storage + 'inbox/';
    if (!(await exists(me.inbox))) await put(me.inbox, '');
    await setAcl(me.inbox, { authenticatedAppend: true }, webId);
    profileAdds.push(`<${webId}> ldp:inbox <${me.inbox}> .`);
  }

  if (!me.typeIndex) {
    me.typeIndex = me.storage + 'settings/publicTypeIndex.ttl';
    profileAdds.push(`<${webId}> solid:publicTypeIndex <${me.typeIndex}> .`);
  }
  let typeIndex = await getDoc(me.typeIndex);
  if (!typeIndex) {
    await put(me.typeIndex, ttl.empty());
    await setAcl(me.typeIndex, { publicRead: true }, webId);
    typeIndex = parseTurtle('', me.typeIndex);
  }
  const docs = APPS.flatMap((app) => [false, true].map((isPublic) => ({ app, isPublic, url: appDoc(me.storage, app, isPublic) })));
  const registered = new Set(typeIndex.getObjects(null, NS.solid + 'instance', null).map((o) => o.value));
  const missing = docs.filter((d) => !registered.has(d.url));
  if (missing.length) {
    await patch(me.typeIndex, missing.map((d) => ttl.registration(me.typeIndex, d.app.id + (d.isPublic ? '-public' : ''), d.app.cls, d.url)).join('\n'));
  }

  me.followersDoc = me.storage + 'social/followers.ttl';
  if (!(await exists(me.followersDoc))) {
    await put(me.followersDoc, ttl.followers());
    await setAcl(me.followersDoc, { publicRead: true }, webId);
  }

  for (const { app, isPublic, url } of docs) {
    if (await exists(url)) continue;
    await put(url, ttl.empty());
    await setAcl(appContainer(me.storage, app, isPublic), isPublic ? { publicRead: true } : { readers: await followers(me) }, webId);
  }

  if (profileAdds.length) await patch(docOf(webId), profileAdds.join('\n'));
  return me;
}

export async function followers(me) {
  const store = await getDoc(me.followersDoc);
  return store ? values(store, me.followersDoc + '#group', NS.vcard + 'hasMember') : [];
}

// Following = a foaf:knows triple in my own profile + a request in their inbox. I also let
// them read my posts right away, so the moment they accept we both see each other's feed.
export async function follow(me, target) {
  webIdIri(target);
  if (!me.knows.includes(target)) {
    await patch(docOf(me.webId), `<${me.webId}> foaf:knows <${target}> .`);
    me.knows.push(target);
  }
  await grantRead(me, target);
  const them = await readProfile(target);
  if (!them.inbox) throw new Error(`${target} has no inbox yet: they need to log in to solid-bird or solid-ping-pong once.`);
  await request('POST', them.inbox, { body: ttl.follow(me.webId, target), type: 'text/turtle' });
}

export async function loadInbox(me) {
  const container = await getDoc(me.inbox);
  if (!container) return [];
  const urls = values(container, me.inbox, NS.ldp + 'contains');
  const items = await Promise.all(urls.map(async (url) => {
    const store = await getDoc(url).catch(() => null);
    const req = store?.getSubjects(NS.rdf + 'type', NS.as + 'Follow', null)[0];
    if (!req) return null;
    const actor = first(store, req, NS.as + 'actor');
    const profile = await readProfile(actor).catch(() => ({ webId: actor }));
    return { url, actor, name: profile.name, published: first(store, req, NS.as + 'published') };
  }));
  return items.filter(Boolean);
}

// Adds someone to the public followers list and rewrites the access control of both app
// containers, so they can read my notes and my videos. The server checks it on the next request.
async function grantRead(me, webId) {
  webIdIri(webId);
  const list = await followers(me);
  if (list.includes(webId)) return;
  await patch(me.followersDoc, `<${me.followersDoc}#group> vcard:hasMember <${webId}> .`);
  list.push(webId);
  for (const app of APPS) await setAcl(appContainer(me.storage, app, false), { readers: list }, me.webId);
}

// Accepting = they may read my posts, and I follow them back (they already granted me access).
export async function accept(me, item) {
  await grantRead(me, item.actor);
  if (!me.knows.includes(item.actor)) {
    await patch(docOf(me.webId), `<${me.webId}> foaf:knows <${item.actor}> .`);
    me.knows.push(item.actor);
  }
  await request('DELETE', item.url);
}

export const decline = (item) => request('DELETE', item.url);

export async function createNote(me, content, isPublic) {
  const doc = appDoc(me.storage, APPS[0], isPublic);
  await patch(doc, ttl.note(`${doc}#${crypto.randomUUID()}`, me.webId, content));
}

export async function createVideo(me, file, caption, isPublic) {
  const doc = appDoc(me.storage, APPS[1], isPublic);
  const id = crypto.randomUUID();
  const media = appContainer(me.storage, APPS[1], isPublic) + 'media/' + id;
  await put(media, file, file.type || 'video/mp4');
  await patch(doc, ttl.video(`${doc}#${id}`, me.webId, caption, media, file.type || 'video/mp4'));
}

// Friends-only videos need the logged-in fetch: a plain <video src> would get a 401.
const blobs = new Map();
export async function mediaUrl(url) {
  if (!blobs.has(url)) blobs.set(url, session.fetch(url).then((r) => (r.ok ? r.blob() : Promise.reject(new Error(r.status)))).then(URL.createObjectURL));
  return blobs.get(url);
}
