// Regression (Digest topic 2 msg 2164/2165, 2026-11-30): stored follows posts get their like/view counts refreshed by
// ID (TweetResultsByRestIds, up to 100 IDs per request), the refreshed counts land in the store, and a 429 stops the
// refresh and reports it as rate-limited. Run: node test/x-refresh-counts.mjs
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const src = fs.readFileSync(new URL('../scripts/clawfeed-x-pipeline.mjs', import.meta.url), 'utf8');
function extract(name, params, args) {
  const start = src.indexOf(name);
  assert.ok(start >= 0, `missing ${name}`);
  const end = src.indexOf('\n}\n', start) + 3;
  return new Function(...params, src.slice(start, end).replace(/^export /, '') + `; return ${name.match(/function (\w+)/)[1]};`)(...args);
}
const makeFn = extract('function makeRefreshCountsFn(', ['X_BEARER_FALLBACK'], ['B']);
const selectRefreshIds = extract('export function selectRefreshIds(', [], []);
const applyRefreshedCounts = extract('export function applyRefreshedCounts(', [], []);

globalThis.location = { hostname: 'x.com' };
globalThis.setTimeout = (f) => { f(); return 0; };
async function run(batches, { status = 200, likes = (id) => Number(id) % 1000 } = {}) {
  const calls = [];
  globalThis.document = { scripts: [{ src: 'https://abs.twimg.com/responsive-web/client-web/main.abc.js' }], cookie: 'ct0=abc' };
  globalThis.fetch = async (url) => {
    if (String(url).includes('abs.twimg.com')) return { ok: true, text: async () => 'e.exports={queryId:"QID",operationName:"TweetResultsByRestIds"}' };
    const vars = JSON.parse(new URL(url).searchParams.get('variables'));
    calls.push(vars.tweetIds.length);
    assert.ok(String(url).includes('/QID/TweetResultsByRestIds'));
    if (status !== 200) return { ok: false, status, text: async () => 'Rate limit exceeded' };
    const tweetResult = vars.tweetIds.map((id) => ({ result: { __typename: 'Tweet', legacy: { id_str: id, favorite_count: likes(id), retweet_count: 1, reply_count: 2, quote_count: 3 }, views: { count: '500' } } }));
    return { ok: true, status: 200, text: async () => JSON.stringify({ data: { tweetResult } }) };
  };
  return { result: await eval(makeFn({ batches }))(), calls };
}

// 250 IDs → 3 charged requests (100, 100, 50), every tweet returned with fresh counts.
const ids = Array.from({ length: 250 }, (_, i) => String(1000 + i));
const batches = [ids.slice(0, 100), ids.slice(100, 200), ids.slice(200)];
const ok = await run(batches);
assert.equal(ok.result.ok, true);
assert.deepEqual(ok.calls, [100, 100, 50]);
assert.equal(ok.result.tweets.length, 250);
assert.equal(ok.result.tweets[0].viewCount, 500);

// A 429 stops at the first request and reports rate-limited (callers stop, never loop).
const limited = await run(batches, { status: 429 });
assert.equal(limited.result.ok, false);
assert.equal(limited.result.rateLimited, true);
assert.deepEqual(limited.calls, [100]);

// The store: a stale 1-like row is updated to its refreshed count; rows outside the window are not selected.
const require = createRequire(new URL('../package.json', import.meta.url));
const Database = require('better-sqlite3');
const db = new Database(':memory:');
db.exec(`CREATE TABLE raw_items (source_type TEXT, external_id TEXT, content TEXT, engagement_json TEXT, published_at TEXT, fetched_at TEXT, UNIQUE(source_type, external_id))`);
const ins = db.prepare(`INSERT INTO raw_items VALUES ('x_following_search', ?, 'post', ?, ?, '2026-11-29 16:00:00')`);
ins.run('111', JSON.stringify({ favoriteCount: 1, viewCount: 99 }), '2026-11-29T16:00:00.000Z');
ins.run('222', JSON.stringify({ favoriteCount: 5 }), '2026-11-30T10:00:00.000Z');
ins.run('333', JSON.stringify({ favoriteCount: 9 }), '2026-11-28T10:00:00.000Z');
const sel = selectRefreshIds(db, { since: '2026-11-29T15:00:00.000Z', until: '2026-11-30T15:00:00.000Z' });
assert.deepEqual(sel.sort(), ['111', '222']);
const n = applyRefreshedCounts(db, [{ id: '111', favoriteCount: 2400, retweetCount: 1, replyCount: 1, quoteCount: 1, viewCount: 90000 }]);
assert.equal(n, 1);
const e = JSON.parse(db.prepare(`SELECT engagement_json FROM raw_items WHERE external_id='111'`).get().engagement_json);
assert.equal(e.favoriteCount, 2400);
assert.equal(e.viewCount, 90000);
assert.ok(e.countsRefreshedAt);
console.log('x-refresh-counts: ok');
