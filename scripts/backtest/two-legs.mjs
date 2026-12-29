// Two-leg tiers (2026-12-28): combo hit, average total odds and flat-stake return per tier on football-data.co.uk
// history, train 2023-24 + 2024-25 vs held out 2025-26 + 2026-27, for the production selectCombo and variants.
// Run: node scripts/backtest/two-legs.mjs [data dir]   (prices and results as in learn-lib matchFromRow)
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import * as L from '../../docs/js/combo-lib.js';
import { matchFromRow } from '../learn/learn-lib.mjs';

const dir = process.argv[2] || 'scripts/backtest/data';
const LG_ORDER = Object.fromEntries(['E0', 'SP1', 'I1', 'D1', 'F1', 'E1', 'N1', 'P1', 'B1', 'T1', 'SC0', 'I2', 'D2', 'SP2', 'F2', 'E2', 'E3', 'SC1', 'G1'].map((l, i) => [l, i]));
const matches = [];
for (const f of (await readdir(dir)).filter((x) => /^\d{4}-[A-Z0-9]+\.csv$/.test(x)).sort()) {
  const [s, lg] = f.replace('.csv', '').split('-');
  if (s === '2223') continue;
  for (const r of L.parseCsv(await readFile(join(dir, f), 'latin1'))) { const m = matchFromRow(r, lg); if (m) matches.push(m); }
}
export const days = new Map();
for (const m of matches) {
  const cd = L.comboDay(m.t);
  if (m.t < cd.start || m.t >= cd.picksEnd) continue;
  if (!days.has(cd.id)) days.set(cd.id, []);
  days.get(cd.id).push(m);
}
const HELD = '2025-07-01';
// v12 Extreme needs form / table data or a stats model behind each leg (legSupport); this history has neither, so the
// backtest treats every leg as supported and tests the band, EV and no-relaxing parts of the rule only.
export const BT_SUPPORT = () => true;
const analysesOf = (ms) => ms.map((m) => ({
  match: { id: m.id, league: { id: m.lg, name: m.lg, order: LG_ORDER[m.lg] ?? 99 }, home: { name: m.home, short: m.home }, away: { name: m.away, short: m.away }, kickoff: m.t },
  st: null, inj: { home: null, away: null }, wx: null,
  legs: m.legs.map((l) => ({ key: l.key, odds: l.odds, src: 'Bet365', prob: l.p, market: l.p, model: null, injury: 0, move: 0, weather: 0, learn: 0, ev: l.p * l.odds - 1, reason: '' })),
}));

/** select(analyses, seed) -> tiers; returns per-tier stats for one part. */
export function run(select, part, names) {
  const T = names.map((name) => ({ name, combos: 0, cw: 0, legs: 0, lw: 0, odds: 0, ret: 0, pr: 0, pat: 0, short: 0, steps: {} }));
  for (const [id, ms] of days) {
    if ((id >= HELD) !== (part === 'held')) continue;
    const won = new Map(ms.flatMap((m) => m.legs.map((l) => [`${m.id}|${l.key}`, l.won])));
    const out = select(analysesOf(ms), id);
    out.forEach((t, i) => {
      const a = T[i];
      if (t.short) a.short++;
      if (t.quality != null) a.steps[t.quality] = (a.steps[t.quality] || 0) + 1;
      if (!t.legs.length || t.short) return;
      const w = t.legs.map((l) => won.get(`${l.matchId}|${l.key}`));
      a.legs += w.length; a.lw += w.filter(Boolean).length;
      a.combos++; a.odds += t.total; a.pr += t.prob; if (t.pattern) a.pat++;
      if (w.every(Boolean)) { a.cw++; a.ret += t.total; }
    });
  }
  return T;
}
export const fmt = (T) => T.map((a) => `${a.name} ${a.combos ? (100 * a.cw / a.combos).toFixed(1) : '-'}% @${a.combos ? (a.odds / a.combos).toFixed(2) : '-'} ROI ${a.combos ? (100 * (a.ret / a.combos - 1)).toFixed(1) : '-'}% pred ${a.combos ? (100 * a.pr / a.combos).toFixed(1) : '-'}% (${a.combos}${a.pat ? `, pattern ${a.pat}` : ''}${a.short ? `, short ${a.short}` : ''})`).join(' | ');
export const stepsOf = (T) => T.map((a) => `${a.name} ${JSON.stringify(a.steps)}`).join(' ');

if (import.meta.url === `file://${process.argv[1]}`) {
  const names = L.TIERS.map((t) => t.name);
  let old = null;
  // before/after: save an earlier lib as docs/js/zz-old-lib.tmp.js (git show 627fcab:docs/js/combo-lib.js = v7, before
  // the Extreme specialty pattern; git show 9abd544:docs/js/combo-lib.js = v11, before the v12 Extreme rule) to compare
  try { old = await import('../../docs/js/zz-old-lib.tmp.js'); } catch { /* not present: after only */ }
  for (const part of ['train', 'held']) {
    console.log(`\n${part}`);
    if (old) console.log(`before (old lib):            ${fmt(run((a, s) => old.selectCombo(a, { seed: s }), part, old.TIERS.map((t) => t.name)))}`);
    const now = run((a, s) => L.selectCombo(a, { seed: s, support: BT_SUPPORT }), part, names);
    console.log(`after  (current lib):        ${fmt(now)}`);
    console.log(`quality steps used: ${stepsOf(now)}`);
  }
}
