// Tells search engines (Bing, Yandex, Seznam, Naver... via api.indexnow.org) about the new daily tips page.
// Free, no account: the key is served by the worker at https://kickoff-radar.pages.dev/<key>.txt.
// Runs in the daily GitHub Action after publishing. Fail-safe: any error logs one line and exits 0.
// Run: node scripts/indexnow.mjs [--dir docs/data/combos] [--date YYYY-MM-DD] [--url https://... (repeatable)]
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { comboDay, isLive } from '../docs/js/combo-lib.js';
import { HOST, INDEXNOW_KEY, validDate } from '../docs/js/tips-pages.js';

export const ENDPOINT = 'https://api.indexnow.org/indexnow';

/** The IndexNow body for a publish day: the new dated page, the day before (now graded), today and the record. */
export function payload(date, prevId = null, extra = []) {
  const urls = [`${HOST}/tips/${date}`, ...(prevId && validDate(prevId) && isLive(prevId) ? [`${HOST}/tips/${prevId}`] : []), `${HOST}/tips/today`, `${HOST}/tips/record`, ...extra];
  return { host: new URL(HOST).host, key: INDEXNOW_KEY, keyLocation: `${HOST}/${INDEXNOW_KEY}.txt`, urlList: [...new Set(urls)] };
}

export async function ping({ dir, date = comboDay(Date.now()).id, extra = [], fetchFn = fetch, timeoutMs = 15000 } = {}) {
  if (!validDate(date)) throw new Error(`bad date ${date}`);
  if (!isLive(date)) throw new Error(`${date} is before Day 1`);
  let prevId = null;
  try {
    const index = JSON.parse(await readFile(join(dir, 'index.json'), 'utf8'));
    prevId = (index.days || []).map((d) => d.date).filter((d) => d < date && isLive(d)).sort().pop() || null;
  } catch { /* index optional */ }
  const body = payload(date, prevId, extra);
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const r = await fetchFn(ENDPOINT, { method: 'POST', headers: { 'content-type': 'application/json; charset=utf-8' }, body: JSON.stringify(body), signal: ac.signal });
    console.log(`indexnow: ${r.status} for ${body.urlList.length} urls`);
    return r.status;
  } finally { clearTimeout(t); }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const a = process.argv;
  const arg = (k) => { const i = a.indexOf(k); return i > 0 ? a[i + 1] : undefined; };
  const extra = a.flatMap((v, i) => (a[i - 1] === '--url' ? [v] : []));
  const dir = arg('--dir') || fileURLToPath(new URL('../docs/data/combos', import.meta.url));
  try { await ping({ dir, date: arg('--date') || undefined, extra }); } catch (e) { console.log(`indexnow skipped: ${e?.message || e}`); }
  process.exitCode = 0;
}
