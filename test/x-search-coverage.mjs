// Regression: a 26h search window with saturated pages is fully covered (skippedWindows 0), and a
// cursor-only page (0 tweets) is never counted as saturated. Run: node test/x-search-coverage.mjs
import fs from 'node:fs';
import assert from 'node:assert/strict';

const src = fs.readFileSync(new URL('../scripts/clawfeed-x-pipeline.mjs', import.meta.url), 'utf8');
const start = src.indexOf('function makeFetchFollowingSearchFn(');
const end = src.indexOf('\n}\n', start) + 3;
const makeFn = new Function('X_BEARER_FALLBACK', 'SEARCH_QUERY_ID_FALLBACK', src.slice(start, end) + '; return makeFetchFollowingSearchFn;')('B', 'Q');

const NOW = Date.parse('2026-11-28T15:10:00Z');
async function runWith(tweetTimes, opts) {
  const calls = [];
  globalThis.location = { hostname: 'x.com' };
  globalThis.document = { scripts: [], cookie: 'ct0=abc' };
  globalThis.setTimeout = (f) => { f(); return 0; };
  globalThis.fetch = async (_url, init) => {
    const { variables } = JSON.parse(init.body);
    const since = Number(/since_time:(\d+)/.exec(variables.rawQuery)[1]) * 1000;
    const until = Number(/until_time:(\d+)/.exec(variables.rawQuery)[1]) * 1000;
    const offset = Number(variables.cursor || 0);
    const inWin = tweetTimes.filter((t) => t >= since && t < until).sort((a, b) => b - a);
    const page = inWin.slice(offset, offset + 20);
    calls.push({ since, until, n: page.length });
    const entries = page.map((t) => ({ entryId: 'tweet-' + t, content: { itemContent: { tweet_results: { result: {
      legacy: { id_str: String(t), full_text: 'OP_CAT ' + t, created_at: new Date(t).toUTCString() },
      core: { user_results: { result: { core: { screen_name: 'u', name: 'u' } } } } } } } } }));
    entries.push({ entryId: 'cursor-bottom', content: { entryType: 'TimelineTimelineCursor', cursorType: 'Bottom', value: String(offset + 20) } });
    const body = { data: { search_by_raw_query: { search_timeline: { timeline: { instructions: [{ entries }] } } } } };
    return { ok: true, status: 200, text: async () => JSON.stringify(body) };
  };
  const fn = eval(makeFn({ query: 'OP_CAT', hours: 26, sliceMinutes: 390, minSliceMinutes: 30, untilMs: NOW, ...opts }));
  return { result: await fn(), calls };
}

// Dense newest hours (saturating the newest window) plus older tweets spread across the 26h.
const times = [];
for (let m = 1; m < 120; m += 2) times.push(NOW - m * 60000);
for (let h = 3; h < 26; h += 1) times.push(NOW - h * 3600000 - 7 * 60000);
const { result } = await runWith(times, { pages: 12, pagesPerSlice: 3 });
assert.equal(result.ok, true);
assert.equal(result.skippedWindows, 0, 'whole 26h covered');
assert.equal(result.count, times.length, 'every tweet in the 26h window found');

// Empty day: cursor-only pages are not saturation and cost one page per window.
const empty = await runWith([], { pages: 12, pagesPerSlice: 3 });
assert.equal(empty.result.saturatedWindows.length, 0, 'cursor-only page is not saturated');
assert.equal(empty.result.skippedWindows, 0);
assert.equal(empty.calls.length, 4);
console.log('x-search-coverage: ok');
