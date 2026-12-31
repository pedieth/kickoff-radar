// Grading-only job, run by .github/workflows/grade.yml every 30 minutes (and in a short watcher loop there).
// Settles pending legs of published days from ESPN final scores as soon as a match is over. It only ever writes
// leg results/scores and the tier results they imply (assertResultsOnly), never publishes and never touches picks.
//   node scripts/combo-grade.mjs [--dir docs/data/combos] [--check] [--wait-file f] [--horizon-min 240]
//   --check      : fetch nothing, write nothing; exit 0 if a pending leg is due within the horizon, else exit 3
//   --wait-file f: write how many seconds the watcher should sleep before the next try (0 = stop watching)
//   --recheck-voids [days]: also re-check void football legs of the last `days` days (default 7; 'all' = every live
//                  day) against every source and correct those a final score shows were played (v19)
// A leg that is due but not final yet (long stoppage, ESPN lag) is re-checked every POLL; one that is due more than
// STALE after its check time is left to the 30-minute schedule (and voided after four days by gradeDay).
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gradeAll, writeIndex, FINISH_MS } from './combo-daily.mjs';
import { serverSources } from '../docs/js/combo-sources.js';
import { isLive } from '../docs/js/combo-lib.js';

export const POLL_MS = 10 * 60e3;
export const STALE_MS = 3 * 3600e3;

/** Seconds the watcher should wait before its next grading pass; 0 means stop (nothing due inside the horizon). */
export function watchWait(days, now, horizonMs) {
  let wait = null;
  for (const d of days) for (const t of d.tiers || []) for (const l of t.legs || []) {
    if (l.result && l.result !== 'pending') continue;
    const due = (l.kickoff || 0) + FINISH_MS;
    let w;
    if (due > now) w = due - now;                      // not over yet: wake up when it should be
    else if (now - due < STALE_MS) w = POLL_MS;        // over but no final score yet: poll
    else continue;                                     // long overdue: the schedule keeps trying
    if (w <= horizonMs && (wait === null || w < wait)) wait = w;
  }
  return wait === null ? 0 : Math.max(60, Math.ceil(wait / 1000));
}

/** Whether a scheduled run should grade (a reason string) or stop at once (null). A leg due within the horizon or
 *  overdue by less than STALE runs every time; a long-overdue one (no result yet, voided after four days) only in
 *  the first half of each UTC hour, so a stuck leg costs one short run an hour instead of two. */
export function shouldRun(days, now, horizonMs) {
  let fresh = null, stale = false;
  for (const d of days) for (const t of d.tiers || []) for (const l of t.legs || []) {
    if (l.result && l.result !== 'pending') continue;
    const due = (l.kickoff || 0) + FINISH_MS;
    if (now - due >= STALE_MS) { stale = true; continue; }
    const w = Math.max(0, due - now);
    if (w <= horizonMs && (fresh === null || w < fresh)) fresh = w;
  }
  if (fresh !== null) return `pending leg due ${fresh ? `in ${Math.round(fresh / 60e3)} min` : 'now'}`;
  if (stale && new Date(now).getUTCMinutes() < 30) return 'long-overdue leg: hourly re-check';
  return null;
}

async function liveDays(dir) {
  const names = (await readdir(dir)).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f) && isLive(f.slice(0, 10))).sort();
  return Promise.all(names.map(async (f) => JSON.parse(await readFile(join(dir, f), 'utf8'))));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
  const dir = arg('--dir') || fileURLToPath(new URL('../docs/data/combos', import.meta.url));
  const horizonMs = Number(arg('--horizon-min') || 240) * 60e3;
  const now = Date.now();
  if (process.argv.includes('--check')) {
    const why = shouldRun(await liveDays(dir), now, horizonMs);
    console.log(why || 'nothing pending inside the horizon');
    process.exit(why ? 0 : 3);
  }
  const ri = process.argv.indexOf('--recheck-voids');
  const rv = ri > 0 ? process.argv[ri + 1] : null;
  const recheckAgeMs = rv === 'all' ? Infinity : Number(rv) > 0 ? Number(rv) * 86400e3 : undefined;
  const { days, changed } = await gradeAll({ dir, src: serverSources({ sports: true }), now, recheck: ri > 0, recheckAgeMs });
  if (changed) await writeIndex(dir, days, now);
  const wait = watchWait(days, Date.now(), horizonMs);
  console.log(`${changed ? `graded ${changed} day(s)` : 'nothing settled'}; ${wait ? `next check in ${Math.round(wait / 60)} min` : 'nothing left to watch'}`);
  const wf = arg('--wait-file');
  if (wf) await writeFile(wf, `${wait}\n`);
}
