// Every document the apps write to a pod must parse, or the pod (and possibly the profile) breaks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Parser } from 'n3';
import { ttl, parseTurtle, values, NS, APPS, handle, webIdIri } from '../src/rdf.js';

const me = 'https://pod.example/alice/profile/card#me';
const bob = 'https://pod.example/bob/profile/card#me';
const evil = 'quote " backslash \\ newline \n tab \t done';

// INSERT DATA bodies are checked by parsing their triples as Turtle with the same prefixes.
const insertBody = (s) => s.replace(/^PREFIX (\w+): (<[^>]+>)$/gm, '@prefix $1: $2 .').replace(/INSERT DATA \{([\s\S]*)\}$/, '$1');

test('follow request', () => {
  const store = parseTurtle(ttl.follow(me, bob), 'https://pod.example/bob/inbox/x');
  const req = store.getSubjects(NS.rdf + 'type', NS.as + 'Follow', null)[0];
  assert.equal(values(store, req, NS.as + 'actor')[0], me);
  assert.equal(values(store, req, NS.as + 'object')[0], bob);
});

test('container acl grants followers read with inheritance', () => {
  const c = 'https://pod.example/alice/solid-bird/';
  const store = parseTurtle(ttl.acl(c, me, { readers: [bob] }), c + '.acl');
  const f = c + '.acl#followers';
  assert.deepEqual(values(store, f, NS.acl + 'agent'), [bob]);
  assert.deepEqual(values(store, f, NS.acl + 'default'), [c]);
  assert.deepEqual(values(store, c + '.acl#owner', NS.acl + 'mode').sort(), ['Control', 'Read', 'Write'].map((m) => NS.acl + m));
});

test('acl without followers and inbox append', () => {
  const d = 'https://pod.example/alice/inbox/';
  const store = parseTurtle(ttl.acl(d, me, { authenticatedAppend: true }), d + '.acl');
  assert.equal(store.getSubjects(NS.acl + 'agent', bob, null).length, 0);
  assert.deepEqual(values(store, d + '.acl#append', NS.acl + 'mode'), [NS.acl + 'Append']);
  const doc = 'https://pod.example/alice/settings/publicTypeIndex.ttl';
  assert.deepEqual(values(parseTurtle(ttl.acl(doc, me, { publicRead: true }), doc + '.acl'), doc + '.acl#public', NS.acl + 'default'), []);
});

test('inserts with hostile text parse and round-trip', () => {
  const doc = 'https://pod.example/alice/solid-bird/posts.ttl';
  const body = ttl.insert([
    ttl.note(doc + '#1', me, evil),
    ttl.video(doc + '#2', me, evil, 'https://pod.example/alice/solid-ping-pong/media/2', 'video/mp4'),
    ttl.registration('https://pod.example/alice/settings/publicTypeIndex.ttl', 'note', APPS[0].cls, doc),
    `<${me}> foaf:knows <${bob}> .`,
  ].join('\n'));
  const quads = new Parser({ baseIRI: doc }).parse(insertBody(body));
  assert.ok(quads.some((q) => q.object.value === evil));
  assert.ok(quads.some((q) => q.predicate.value === NS.solid + 'forClass'));
});

test('IRIs that could break out of <...> are rejected', () => {
  assert.equal(webIdIri(bob), bob);
  for (const bad of ['javascript:alert(1)', `${bob}> . <${me}> foaf:knows <x`, 'https://x/a b', 'not a url']) {
    assert.throws(() => webIdIri(bad));
  }
});

test('followers group and handle', () => {
  const doc = 'https://pod.example/alice/social/followers.ttl';
  assert.equal(parseTurtle(ttl.followers(), doc).getSubjects(null, NS.vcard + 'Group', null)[0].value, doc + '#group');
  assert.equal(handle(me), 'alice');
  assert.equal(handle('https://alice.pod.example/profile/card#me'), 'alice');
});
