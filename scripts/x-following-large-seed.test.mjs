import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { mergeListRows } from './x-following-merge.mjs';

// 2026-12-25: with 3,800 saved rows inlined, `openclaw browser evaluate --fn` was ~1 MB and the launcher crashed. The
// real resume path must hand the browser the same small function whatever has been saved, and keep every saved row.
const source = fs.readFileSync(new URL('./clawfeed-x-pipeline.mjs', import.meta.url), 'utf8');
const slice = (from, to) => source.slice(source.indexOf(from), source.indexOf(to, source.indexOf(from) + 1));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'following-large-'));
const artifact = path.join(dir, 'partial.json');
const bio = 'Building things — 比特币 🇺🇸 "quotes" \\ and <tags> '.repeat(8).slice(0, 320);
const rows = Array.from({ length: 5200 }, (_, i) => ({ handle: `@user${i}`, screenName: `user${i}`, name: `User ${i} 🚀`, restId: String(i), bio, location: 'Somewhere', followersCount: i, verified: false }));

let sent = null;
let reply = null;
const load = () => vm.runInNewContext(`${slice('function makeFetchFollowingListFn(', '\nfunction ')}\n(${slice('async function fetchFollowingList(', '\nasync function syncFollowersProfiles(')})`, {
  X_BEARER_FALLBACK: 'fixture', FOLLOWING_QUERY_ID_FALLBACK: 'fixture', DEFAULT_DB: path.join(dir, 'x.db'), process, Number, Math, JSON, Array, Error,
  readFileSync: fs.readFileSync, prepareOwnXTab: () => {}, mergeListRows, evaluateOnX: async (fn) => { sent = fn; return reply; },
});
const run = (saved, answer) => { fs.writeFileSync(artifact, JSON.stringify(saved)); reply = answer; return load()({ pages: 64, resumeArtifact: artifact }); };

const saved = { complete: false, following: rows, pages: [{ page: 0, cursor: 'OLD' }, { page: 1, cursor: 'NIGHT-4' }] };
assert.ok(JSON.stringify(rows).length > 2_000_000, 'the fixture is well past the size that crashed');
const out = await run(saved, { ok: true, complete: true, pages: [{ page: 0, cursor: null }], following: [{ handle: '@User7', screenName: 'User7', name: 'Renamed', restId: '7' }, { handle: '@newfollow', screenName: 'newfollow' }] });
assert.ok(Buffer.byteLength(sent) < 40_000, `the browser function stays small (${Buffer.byteLength(sent)} bytes)`);
assert.ok(sent.includes('NIGHT-4') && !sent.includes('user4999'), 'only the cursor crosses, no saved rows');
assert.equal(out.following.length, 5201);
assert.equal(out.following.filter((r) => /^@user7$/i.test(r.handle)).length, 1, 'one row per handle, whatever its case');
assert.equal(out.following.find((r) => /^@user7$/i.test(r.handle)).name, 'Renamed', 'the fresh row wins');
assert.equal(out.following.find((r) => r.handle === '@user4999').bio, bio, 'saved bios survive');
assert.equal(out.pagesFetched, 1);

// Budget refused before the first page: nothing lost, and the cursor is kept for the next night.
const denied = await run(saved, { ok: false, complete: false, budgetDenied: true, pages: [], following: [] });
assert.equal(denied.following.length, 5200);
assert.equal(denied.pagesFetched, 0);
assert.equal(denied.pages.at(-1).cursor, 'NIGHT-4');

// A finished list is not resumed: no cursor, and unfollowed handles are not carried over.
const fresh = await run({ ...saved, complete: true }, { ok: true, complete: true, pages: [{ page: 0, cursor: null }], following: [{ handle: '@only' }] });
assert.ok(!sent.includes('NIGHT-4'));
assert.equal(fresh.following.length, 1);
fs.rmSync(dir, { recursive: true, force: true });
console.log('large-seed: 5,200 saved rows never reach the command line; rows, cursor and fresh start are kept');
