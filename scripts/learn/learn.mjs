// Weekly learning job (run by .github/workflows/learn.yml, Monday 04:00 UTC).
//   1. fetches football-data.co.uk season CSVs (the current season's files update weekly) and our own graded combos
//   2. holds out the most recent HOLDOUT_DAYS; fits a shrunk, capped calibration per market x odds band on
//      everything before it (plus own graded legs, weighted only by their count)
//   3. scores the current docs/data/learned.json and the candidate on the held-out window with the production
//      selection; writes the candidate only if it wins (lower log loss, no tier's leg or combo hit rate lower)
//   4. always rewrites docs/data/learn-log.json (last runs, why kept or adopted, calibration and signal reports)
// Run: node scripts/learn/learn.mjs [--fetch] [--data dir] [--now ms]
import { readFile, writeFile, readdir, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCsv, isLive } from '../../docs/js/combo-lib.js';
import {
  matchFromRow, ownObs, fitAdj, evaluate, decide, calibration, signalReport, neutral, loadLearned,
  marketType, tierOf, HOLDOUT_DAYS, PRIOR_N,
} from './learn-lib.mjs';

const LEAGUES = ['E0', 'E1', 'E2', 'E3', 'SC0', 'SC1', 'D1', 'D2', 'I1', 'I2', 'SP1', 'SP2', 'F1', 'F2', 'N1', 'B1', 'P1', 'T1', 'G1'];
const root = fileURLToPath(new URL('../../', import.meta.url));
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const now = Number(arg('--now', Date.now()));
const dataDir = arg('--data', join(root, 'scripts/backtest/data'));
const LEARNED = join(root, 'docs/data/learned.json');
const LOG = join(root, 'docs/data/learn-log.json');
const COMBOS = join(root, 'docs/data/combos');
const readJson = async (f) => { try { return JSON.parse(await readFile(f, 'utf8')); } catch { return null; } };
const today = new Date(now).toISOString().slice(0, 10);

/** Last five seasons, e.g. 2223 .. 2627 in Dec 2026. */
function seasons() {
  const d = new Date(now);
  const y = d.getUTCMonth() >= 6 ? d.getUTCFullYear() : d.getUTCFullYear() - 1;
  return [4, 3, 2, 1, 0].map((k) => { const a = (y - k) % 100; return `${String(a).padStart(2, '0')}${String((a + 1) % 100).padStart(2, '0')}`; });
}

async function fetchCsvs() {
  await mkdir(dataDir, { recursive: true });
  const ss = seasons();
  const have = new Set(await readdir(dataDir));
  const jobs = [];
  for (const s of ss) for (const l of LEAGUES) {
    const f = `${s}-${l}.csv`;
    if (have.has(f) && s !== ss[ss.length - 1] && s !== ss[ss.length - 2]) continue; // finished seasons don't change
    jobs.push([s, l, f]);
  }
  let ok = 0;
  for (let i = 0; i < jobs.length; i += 8) {
    await Promise.all(jobs.slice(i, i + 8).map(async ([s, l, f]) => {
      try {
        const r = await fetch(`https://www.football-data.co.uk/mmz4281/${s}/${l}.csv`, { signal: AbortSignal.timeout(30000) });
        if (!r.ok) return;
        await writeFile(join(dataDir, f), Buffer.from(await r.arrayBuffer()));
        ok++;
      } catch { /* keep the cached copy */ }
    }));
  }
  console.log(`fetched ${ok}/${jobs.length} season files`);
}

async function loadMatches() {
  const keep = new Set(seasons());
  const out = [];
  for (const f of (await readdir(dataDir)).filter((x) => /^\d{4}-[A-Z0-9]+\.csv$/.test(x)).sort()) {
    const [s, lg] = f.replace('.csv', '').split('-');
    if (!keep.has(s)) continue;
    for (const r of parseCsv(await readFile(join(dataDir, f), 'latin1'))) {
      const m = matchFromRow(r, lg);
      if (m && m.t < now) out.push(m);
    }
  }
  return out.sort((a, b) => a.t - b.t);
}

async function loadOwn() {
  const days = [];
  try {
    for (const f of (await readdir(COMBOS)).filter((x) => /^\d{4}-\d{2}-\d{2}\.json$/.test(x) && isLive(x.slice(0, 10)))) { const d = await readJson(join(COMBOS, f)); if (d) days.push(d); }
  } catch { /* none yet */ }
  return ownObs(days);
}

if (process.argv.includes('--fetch')) await fetchCsvs();
const t0 = Date.now();
const matches = await loadMatches();
const own = await loadOwn();
if (!matches.length) { console.log('no match data; nothing learned, learned.json left as it is'); process.exit(0); }
const last = matches[matches.length - 1].t;
const cut = last - HOLDOUT_DAYS * 86400e3;
const train = matches.filter((m) => m.t < cut), hold = matches.filter((m) => m.t >= cut);
const BT_KEYS = new Set(['1X2:H', '1X2:D', '1X2:A', 'DC:1X', 'DC:X2', 'DC:12', 'OU:2.5:O', 'OU:2.5:U']);
// own legs: always for markets the history can't test (BTTS, 1st half, other lines); for the rest only before the window
const ownFit = own.filter((o) => !BT_KEYS.has(o.key) || o.t < cut);
const obs = [...train.flatMap((m) => m.legs.map((l) => ({ ...l, lg: m.lg, t: m.t }))), ...ownFit];
const fit = fitAdj(obs);
const candRaw = { v: 1, version: 0, date: today, n: obs.length, adj: fit.adj };
const curRaw = await readJson(LEARNED);
const cur = loadLearned(curRaw);
const cand = loadLearned(candRaw);
const before = evaluate(hold, cur);
const after = evaluate(hold, cand);
const verdict = decide(before, after);
console.log(`${matches.length} matches (${train.length} fit, ${hold.length} held out from ${new Date(cut).toISOString().slice(0, 10)}), own graded legs ${own.length}; ${(Date.now() - t0) / 1000}s`);
console.log('current  ', JSON.stringify(before));
console.log('candidate', JSON.stringify(after));
console.log(verdict.adopt ? `ADOPT: ${verdict.why}` : `KEEP current: ${verdict.why}`);

const results = matches.length + own.length; // matches with results plus our own graded legs
const heldOut = { from: new Date(cut).toISOString().slice(0, 10), to: new Date(last).toISOString().slice(0, 10), matches: hold.length, before, after };
let file;
if (verdict.adopt) {
  file = { ...candRaw, version: (cur?.version || 0) + 1, results, prior: PRIOR_N, cells: fit.n, heldOut, checkedAt: today, lastCheck: verdict.why };
} else {
  // keep the current adjustment exactly; only the check stamp changes
  file = curRaw && cur ? { ...curRaw, checkedAt: today, checkedResults: results, lastCheck: verdict.why } : { ...neutral(today), checkedAt: today, checkedResults: results, lastCheck: verdict.why, heldOut };
}
await writeFile(LEARNED, `${JSON.stringify(file, null, 1)}\n`);

const all = [...matches.flatMap((m) => m.legs.map((l) => ({ ...l, lg: m.lg }))), ...own];
const log = (await readJson(LOG)) || { v: 1, runs: [] };
log.runs = [{ date: today, adopted: verdict.adopt, why: verdict.why, n: obs.length, own: own.length, heldOut: { from: heldOut.from, to: heldOut.to, before, after }, candidate: fit.adj }, ...(log.runs || [])].slice(0, 26);
log.report = {
  date: today,
  byMarket: calibration(all, (o) => marketType(o.key)),
  byTier: calibration(all, (o) => tierOf(o.odds)),
  byLeague: calibration(all, (o) => o.lg),
  own: { legs: own.length, byMarket: calibration(own, (o) => marketType(o.key)), bySport: calibration(own, (o) => `${o.sport || 'football'}|${tierOf(o.odds)}`), signals: signalReport(own) },
};
await writeFile(LOG, `${JSON.stringify(log, null, 1)}\n`);
