// v24 ablation (2027-01-02, owner: "remove whatever makes accuracy low, upgrade whatever makes it go up").
// Same wide pool, splits and v23 production selection (3-leg tiers, market mix, BTTS slot in Hard, 1X2 / DC at
// Polymarket). Each variant removes or swaps ONE thing: the probability basis (Betfair Exchange / Pinnacle / market
// average, goal grid vs direct de-vig), a price source, the EV gate, the Hard fairPm rule, relaxed fallbacks,
// smaller leagues, a train-fitted calibration, league / market exclusions.
// train = 2023-24 + 2024-25, held = 2025-07..2026-08 + Aug-Dec 2026 (real Polymarket prices).
// Pools: WIDE_OUT = the v17 wide pool dir (all.json); V24_POOLS = dir with <name>/all.json made by wide/altpool.mjs.
// Run (repo root): WIDE_OUT=.. V24_POOLS=.. node scripts/backtest/v24.mjs <variant> [--json out.json]
import { readFileSync, writeFileSync } from 'node:fs';
const name = process.argv[2];
const jsonOut = process.argv.includes('--json') ? process.argv[process.argv.indexOf('--json') + 1] : null;

// calibration fitted on the train seasons only: per market key x probability bucket (width 1/B), shrunk to 0 with a
// prior of `prior` legs, capped at +-cap. Applied to our probability before EV and ranking.
function fitCal(D, { B = 20, prior = 300, cap = 0.04, minN = 150, keys = null } = {}) {
  const acc = {};
  for (const m of D) {
    if (!(m.s === '2324' || m.s === '2425')) continue;
    for (const [k, l] of Object.entries(m.legs)) {
      if (keys && !keys.test(k)) continue;
      const c = `${k}|${Math.min(B - 1, Math.floor(l.p * B))}`;
      (acc[c] ||= [0, 0]); acc[c][0]++; acc[c][1] += l.w - l.p;
    }
  }
  const cal = {};
  for (const [c, [n, r]] of Object.entries(acc)) if (n >= minN) cal[c] = Math.max(-cap, Math.min(cap, r / (n + prior)));
  return (key, p) => p + (cal[`${key}|${Math.min(B - 1, Math.floor(p * B))}`] || 0);
}

const VARIANTS = {
  v23: {},
  // --- probability basis (what "our chance" is built from) ---
  'basis Pinnacle (grid)': { pool: 'ps' },
  'basis market average (grid)': { pool: 'avg' },
  'basis Betfair, direct 1X2/DC/OU2.5 de-vig': { pool: 'bfedirect' },
  'basis Pinnacle, direct 1X2/DC/OU2.5 de-vig': { pool: 'psdirect' },
  'basis average, direct 1X2/DC/OU2.5 de-vig': { pool: 'avgdirect' },
  // --- price sources ---
  'no Polymarket 1X2/DC price (Bet365)': { a: { pmMl: false } },
  'no Polymarket at all (Bet365 only)': { a: { pm: 'none', pmMl: false } },
  'no Hard fairPm (PM chance in Hard)': { noFairPm: true },
  // --- gates / fallbacks ---
  'no EV gate (price ignored)': { evOff: true },
  'EV >= 0 on every leg (no negative-EV fallback)': { keep: (l) => l.ev >= -1e-9 },
  'reliable leagues only': { keep: (l, m) => RELIABLE.has(m.lg) },
  'no relaxed fallbacks (relax off)': { s: { relax: false } },
  // --- calibration (learn-style adjustment) ---
  'learn cap 3 pts (production style, 10 buckets)': { cal: { B: 10, cap: 0.03, prior: 300, minN: 200 } },
  'calibration 20 buckets cap 4': { cal: {} },
  'calibration 20 buckets uncapped': { cal: { cap: 1 } },
  'calibrate 1X2 only': { cal: { keys: /^1X2:/ } },
  'calibrate draw only': { cal: { keys: /^1X2:D$/ } },
  'v24 production (combo-lib DRAW_CAL)': { libAdj: true },
  'calibrate 1X2 + DC': { cal: { keys: /^(1X2|DC):/ } },
  // --- exclusions found by the pool calibration table ---
  'drop H1OU 1.5 over': { keep: (l) => l.key !== 'H1OU:1.5:O' },
  'drop OU 1.5 over': { keep: (l) => l.key !== 'OU:1.5:O' },
  'drop 1X2 draw': { keep: (l) => l.key !== '1X2:D' },
  'drop league D2': { keep: (l, m) => m.lg !== 'D2' },
  'drop leagues D2 + E1': { keep: (l, m) => m.lg !== 'D2' && m.lg !== 'E1' },
  // --- recent form (production legSupport / formAgrees / noContrary on each side's last 5 league games) ---
  'form gate (production support, last 5)': { form: true, support: 'prod' },
  'form as contrary check only': { form: true },
};
// combos of the winners are added by name: "A + B" (pool from the first that has one)
const RELIABLE = new Set(['E0', 'SP1', 'I1', 'D1', 'F1', 'N1', 'P1', 'E1', 'B1', 'T1', 'SC0', 'D2']);
function spec(n) {
  if (VARIANTS[n]) return VARIANTS[n];
  const parts = n.split(' + ').map((x) => VARIANTS[x]);
  if (parts.some((x) => !x)) throw new Error(`unknown variant ${n}`);
  const keeps = parts.map((x) => x.keep).filter(Boolean);
  return parts.reduce((acc, x) => ({ ...acc, ...x, a: { ...acc.a, ...x.a }, s: { ...acc.s, ...x.s }, keep: keeps.length ? (l, m) => keeps.every((k) => k(l, m)) : undefined }), {});
}
const V = spec(name);
if (V.pool) process.env.WIDE_OUT = `${process.env.V24_POOLS}/${V.pool}`;
const S = await import('./wide/sim.mjs');
const L = S.L;
const D = JSON.parse(readFileSync(`${process.env.WIDE_OUT || 'scripts/backtest/wide/out'}/all.json`)).filter((m) => m.s !== '2223');
// last-5 form per team (all football-data divisions, by team name, chronological; the live build reads ESPN's last 5)
const FORM = new Map();
if (V.form) {
  const all = JSON.parse(readFileSync(`${process.env.WIDE_OUT || 'scripts/backtest/wide/out'}/all.json`)).sort((x, y) => x.t - y.t);
  const hist = new Map();
  const snap = (team) => { const g = (hist.get(team) || []).slice(-5); return { n: g.length, scores: g, gf: g.reduce((s, x) => s + x.f, 0), ga: g.reduce((s, x) => s + x.a, 0), scored: g.filter((x) => x.f > 0).length }; };
  for (const m of all) {
    FORM.set(m.id, { home: snap(m.home), away: snap(m.away) });
    for (const [tm, f, a] of [[m.home, m.h, m.a], [m.away, m.a, m.h]]) { if (!hist.has(tm)) hist.set(tm, []); hist.get(tm).push({ f, a }); }
  }
}
const adj = V.cal ? fitCal(D, V.cal) : V.libAdj ? (key, p) => L.drawCal(key, p, 'Betfair Exchange') : null;
const tiers = V.noFairPm ? L.TIERS3.map(({ fairPm, ...t }) => t) : L.TIERS3;
const sel = { famCaps: L.FAM_CAPS, mixNeed: L.MIX_NEED, famTiers: L.FAM_TIERS, ...V.s };
const aopts = { pm: 'synth', pmMl: true, ...V.a, adj: adj || undefined, keep: (V.keep || V.evOff) ? (leg, m) => { if (V.evOff) leg.ev = 0; return !V.keep || V.keep(leg, m); } : undefined };

const res = {};
const bump = (o, k, w, p) => { const x = (o[k] ||= [0, 0, 0]); x[0]++; x[1] += w; x[2] += p; };
for (const [id, ms] of S.days) {
  const part = S.partOf(id);
  const pk = part === 'train' ? 'train' : 'held';
  const won = new Map(ms.flatMap((m) => Object.entries(m.legs).map(([k, l]) => [`${m.id}|${k}`, l.w])));
  const lgOf = new Map(ms.map((m) => [m.id, m.lg]));
  const an = S.analyses(ms, aopts);
  if (V.form) for (const a of an) a.st = FORM.get(a.match.id) || null;
  const out = L.selectCombo(an, { seed: id, support: V.support === 'prod' ? L.legSupport : () => true, tiers, perTier: 3, ...sel });
  const R = (res[pk] ||= { tiers: tiers.map((t) => ({ name: t.name, days: 0, n: 0, w: 0, odds: 0, pr: 0, ln: 0, lw: 0, fill: {} })), fam: {}, lg: {}, bucket: {} });
  out.forEach((t, i) => {
    const a = R.tiers[i]; a.days++;
    if (!t.legs.length || t.short) return;
    const w = t.legs.map((l) => won.get(`${l.matchId}|${l.key}`));
    const hit = w.every(Boolean) ? 1 : 0;
    a.n++; a.odds += t.total; a.pr += t.prob; a.w += hit; a.ln += w.length; a.lw += w.filter(Boolean).length;
    bump(a.fill, String(t.fill || '?').slice(0, 1) + (t.quality >= 3 && t.quality < 8 ? `${t.quality}` : ''), hit, t.prob);
    t.legs.forEach((l, j) => {
      bump(R.fam, `${t.name}|${L.fam(l.key)}`, w[j], l.prob);
      bump(R.lg, lgOf.get(l.matchId), w[j], l.prob);
      bump(R.bucket, `${Math.floor(l.prob * 10) / 10}`, w[j], l.prob);
    });
  });
}
const f1 = (x) => x.toFixed(1);
const line = (a) => `${a.name} ${a.n ? f1(100 * a.w / a.n) : '-'}% @${a.n ? (a.odds / a.n).toFixed(2) : '-'} (${a.n}/${a.days}) legs ${a.ln ? f1(100 * a.lw / a.ln) : '-'}% pred ${a.n ? f1(100 * a.pr / a.n) : '-'}%`;
console.log(`\n## ${name}`);
for (const p of ['train', 'held']) console.log(`  ${p.padEnd(5)} ${res[p].tiers.map(line).join(' | ')}`);
if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ name, res }));
