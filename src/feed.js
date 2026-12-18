// Finding friends and their content with Comunica link traversal. The only starting point is
// my WebID: the engine follows foaf:knows to friends' profiles, then their type index and
// storage to the documents holding notes and videos. Documents I may not read are skipped.
import { QueryEngine } from '@comunica/query-sparql-link-traversal-solid';
import { session } from './solid.js';
import { queries, streamRows, skipMedia } from './rdf.js';

const engine = new QueryEngine();
// no-store + invalidateHttpCache: every feed load re-reads the pods, so access granted a moment
// ago (an accepted follow request) shows up on the next load.
const rdfOnlyFetch = skipMedia((input, init) => session.fetch(input, { ...init, cache: 'no-store' }));

async function run(query, webId, onRow) {
  await engine.invalidateHttpCache();
  return streamRows(engine, query, { sources: [webId], lenient: true, fetch: rdfOnlyFetch }, onRow);
}

export const loadFeed = (webId, onPost) => run(queries.feed(webId), webId, onPost);
export const loadSuggestions = (webId, onPerson) => run(queries.suggestions(webId), webId, onPerson);
