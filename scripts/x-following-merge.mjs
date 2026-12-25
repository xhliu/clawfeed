// Merges the handles saved by earlier nights with the ones a resumed list pass just read. This runs in Node: the saved
// rows used to be inlined into the browser `evaluate --fn` argument, and at 3,800 rows (~1 MB) the openclaw launcher
// died with "RangeError: Maximum call stack size exceeded" (2026-12-25). Fresh rows replace saved ones; order is kept.
const keyOf = (row) => String(row?.handle || row?.screenName || '').replace(/^@/, '').toLowerCase();
export function mergeListRows(saved, fresh) {
  const rows = new Map();
  for (const row of [...(Array.isArray(saved) ? saved : []), ...(Array.isArray(fresh) ? fresh : [])]) {
    const key = keyOf(row);
    if (key) rows.set(key, row);
  }
  return [...rows.values()];
}
