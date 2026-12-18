// Runs the real feed queries with Comunica link traversal against fake pods on localhost.
// Also guards the @comunica overrides in package.json: with mismatched versions the engine
// fails to construct.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { QueryEngine } from '@comunica/query-sparql-link-traversal-solid';
import { NS, queries, streamRows, skipMedia } from '../src/rdf.js';

const P = Object.entries(NS).map(([p, iri]) => `@prefix ${p}: <${iri}> .`).join('\n');
const note = (name, label) => `${P}
<#1> a as:Note ; as:attributedTo </${name}/profile/card#me> ; as:content "${label} from ${name}" ; as:published "2026-12-01T10:00:00Z"^^xsd:dateTime .`;
const pod = (name, knows = []) => ({
  [`/${name}/profile/card`]: `${P}
<#me> a foaf:Person ; foaf:name "${name}" ; pim:storage </${name}/> ;
  solid:publicTypeIndex </${name}/settings/publicTypeIndex.ttl> ${knows.map((k) => `; foaf:knows </${k}/profile/card#me>`).join(' ')} .`,
  [`/${name}/settings/publicTypeIndex.ttl`]: `${P}
<#note> a solid:TypeRegistration ; solid:forClass as:Note ; solid:instance </${name}/solid-bird/posts.ttl> .
<#note-public> a solid:TypeRegistration ; solid:forClass as:Note ; solid:instance </${name}/solid-bird/public/posts.ttl> .
<#video> a solid:TypeRegistration ; solid:forClass as:Video ; solid:instance </${name}/solid-ping-pong/videos.ttl> .`,
  [`/${name}/`]: `${P}\n<> a ldp:Container ; ldp:contains </${name}/solid-ping-pong/> .`,
  [`/${name}/solid-ping-pong/`]: `${P}\n<> a ldp:Container ; ldp:contains </${name}/solid-ping-pong/videos.ttl>, </${name}/solid-ping-pong/media/1> .`,
  [`/${name}/solid-bird/posts.ttl`]: note(name, 'friends only'),
  [`/${name}/solid-bird/public/posts.ttl`]: note(name, 'public'),
  [`/${name}/solid-ping-pong/videos.ttl`]: `${P}
<#1> a as:Video ; as:attributedTo </${name}/profile/card#me> ; as:name "clip by ${name}" ; as:url </${name}/solid-ping-pong/media/1> ; as:published "2026-12-01T10:00:00Z"^^xsd:dateTime .`,
});
// alice follows bob and carol. bob let alice in, carol did not. dave is a friend of bob only.
const docs = { ...pod('alice', ['bob', 'carol']), ...pod('bob', ['dave']), ...pod('carol'), ...pod('dave') };
const forbidden = (url) => /^\/(carol|dave)\/solid-[^/]+\/(?!public\/)/.test(url);

const server = http.createServer((req, res) => {
  if (req.url.includes('/media/')) return res.writeHead(200, { 'Content-Type': 'video/mp4' }).end(Buffer.alloc(1e6));
  if (forbidden(req.url)) return res.writeHead(403).end();
  if (!docs[req.url]) return res.writeHead(404).end();
  res.writeHead(200, { 'Content-Type': 'text/turtle' }).end(docs[req.url]);
});

// Only localhost may be fetched, so the test never waits on the internet.
const localOnly = (input, init) => (String(input.url ?? input).startsWith('http://localhost:') ? fetch(input, init) : Promise.resolve(new Response('', { status: 404 })));

test('feed and suggestions by link traversal', { timeout: 30000 }, async (t) => {
  await new Promise((r) => server.listen(0, r));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const base = `http://localhost:${server.address().port}`;
  // The fake pods are written with root-relative IRIs: make them absolute for this server.
  for (const k of Object.keys(docs)) docs[k] = docs[k].replaceAll(' </', ` <${base}/`);
  const me = `${base}/alice/profile/card#me`;
  const context = { sources: [me], lenient: true, fetch: skipMedia(localOnly) };

  const rows = [];
  await streamRows(new QueryEngine(), queries.feed(me), context, (r) => rows.push(r));
  const got = new Set(rows.map((r) => `${r.name}: ${r.content || r.caption}`));
  const expect = ['alice: friends only from alice', 'bob: friends only from bob', 'bob: public from bob', 'bob: clip by bob',
    'carol: public from carol', 'dave: public from dave'];
  for (const e of expect) assert.ok(got.has(e), `${e} missing in: ${[...got].join(', ')}`);
  assert.ok(!got.has('carol: friends only from carol') && !got.has('dave: friends only from dave'), 'no access granted');
  assert.ok(rows.some((r) => r.name === 'dave' && r.via === `${base}/bob/profile/card#me`), 'dave reached through bob');
  assert.ok(rows.some((r) => r.url === `${base}/bob/solid-ping-pong/media/1`));

  const people = [];
  await streamRows(new QueryEngine(), queries.suggestions(me), context, (r) => people.push(r.person));
  assert.ok(people.includes(`${base}/dave/profile/card#me`));
});
