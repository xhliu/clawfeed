import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { meteredEvaluate } from './x-browser-metered-evaluate.mjs';
import { mergeListRows } from './x-following-merge.mjs';

// Stuck tail (2026-12-20): past the last user X returns pages with only Top/Bottom cursor entries and a new bottom
// cursor each time. The pass must stop there as complete instead of spending its page budget and staying partial.
const source = fs.readFileSync(new URL('./clawfeed-x-pipeline.mjs', import.meta.url), 'utf8');
const start = source.indexOf('function makeFetchFollowingListFn(');
const end = source.indexOf('\nfunction ', start + 1);
const factory = vm.runInNewContext('(' + source.slice(start, end) + ')', { X_BEARER_FALLBACK: 'fixture', FOLLOWING_QUERY_ID_FALLBACK: 'fixture' });

const cursorEntry = (type, value) => ({ entryId: `cursor-${type}-${value}`, content: { entryType: 'TimelineTimelineCursor', cursorType: type, value } });
const userEntry = (screen, id) => ({ entryId: `user-${id}`, content: { entryType: 'TimelineTimelineItem', itemContent: { user_results: { result: { __typename: 'User', rest_id: id, core: { screen_name: screen, name: screen }, legacy: {} } } } } });
let calls = 0;
const page = (entries) => new Response(JSON.stringify({ data: { user: { result: { timeline: { timeline: { instructions: [{ entries }] } } } } } }), { status: 200 });
const fetchStub = async () => {
  calls += 1;
  if (calls === 1) return page([userEntry('gamma', '3'), cursorEntry('Top', 't1'), cursorEntry('Bottom', 'b1')]);
  return page([cursorEntry('Top', `t${calls}`), cursorEntry('Bottom', `b${calls}`)]); // cursor-only, new cursor each time
};
const seedFollowing = [{ handle: '@alpha', screenName: 'alpha', name: 'Alpha', restId: '1' }];
const fn = factory({ pages: 20, startCursor: 'RESUME' });
const context = vm.createContext({
  Response, setTimeout: (f) => f(), location: { hostname: 'x.com' },
  document: { scripts: [], cookie: 'ct0=fixture; twid=u%3D123' },
  window: { fetch: fetchStub },
});
const out = await meteredEvaluate({ fn, evaluate: async (code) => vm.runInContext('(' + code + ')()', context), guard: async () => {}, reserve: async () => {}, sleep: async () => {}, timeoutMs: 2000 });
assert.equal(out.ok, true);
assert.equal(out.complete, true, 'cursor-only tail page ends the list');
assert.equal(calls, 2, 'stops at the first cursor-only page instead of spending the budget');
assert.deepEqual(mergeListRows(seedFollowing, out.following).map((x) => x.handle).sort(), ['@alpha', '@gamma']);

// A completed artifact makes the next pass start fresh: no cursor, no seed.
const fl = source.slice(source.indexOf('async function fetchFollowingList('), source.indexOf('async function syncFollowersProfiles('));
assert.match(fl, /if \(prior\.complete !== true\)/);
console.log('stuck-tail: cursor-only page completes the pass; a complete artifact is not resumed');
