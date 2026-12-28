// Superseded 2026-12-28 by two-legs.mjs (2-leg tiers; repair/spread options no longer exist). Kept for the record.
// Selection variants on football-data.co.uk history (same data as the README): match-reuse repair and kickoff spread.
// Run: node scripts/backtest/select.mjs [data dir]   (data dir default ../bt/data or scripts/backtest/data)
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { parseCsv, comboDay, selectCombo, TIERS, LEGS_PER_TIER } from '../../docs/js/combo-lib.js';
import { matchFromRow } from '../learn/learn-lib.mjs';

const dir = process.argv[2] || 'scripts/backtest/data';
const LG_ORDER = Object.fromEntries(['E0', 'SP1', 'I1', 'D1', 'F1', 'E1', 'N1', 'P1', 'B1', 'T1', 'SC0', 'I2', 'D2', 'SP2', 'F2', 'E2', 'E3', 'SC1', 'G1'].map((l, i) => [l, i]));
const matches = [];
for (const f of (await readdir(dir)).filter((x) => /^\d{4}-[A-Z0-9]+\.csv$/.test(x)).sort()) {
  const [s, lg] = f.replace('.csv', '').split('-');
  if (s === '2223') continue; // burn-in season in the README
  for (const r of parseCsv(await readFile(join(dir, f), 'latin1'))) { const m = matchFromRow(r, lg); if (m) matches.push(m); }
}
const days = new Map();
for (const m of matches) {
  const cd = comboDay(m.t);
  if (m.t < cd.start || m.t >= cd.picksEnd) continue;
  if (!days.has(cd.id)) days.set(cd.id, []);
  days.get(cd.id).push(m);
}
const HELD = '2025-07-01';
function run(opts, part) {
  const T = Object.fromEntries(TIERS.map((t) => [t.id, { legs: 0, won: 0, combos: 0, cw: 0, short: 0 }]));
  let reuse = 0, sameKo = 0, nDays = 0;
  for (const [id, ms] of days) {
    if ((id >= HELD) !== (part === 'held')) continue;
    nDays++;
    const analyses = ms.map((m) => ({
      match: { id: m.id, league: { id: m.lg, name: m.lg, order: LG_ORDER[m.lg] ?? 99 }, home: { name: m.home, short: m.home }, away: { name: m.away, short: m.away }, kickoff: m.t },
      st: null, inj: { home: null, away: null }, wx: null,
      legs: m.legs.map((l) => ({ key: l.key, odds: l.odds, src: 'Bet365', prob: l.p, market: l.p, model: null, injury: 0, move: 0, weather: 0, learn: 0, ev: l.p * l.odds - 1, reason: '' })),
    }));
    const won = new Map(ms.flatMap((m) => m.legs.map((l) => [`${m.id}|${l.key}`, l.won])));
    const out = selectCombo(analyses, { seed: id, ...opts });
    const seen = new Map();
    TIERS.forEach((t, i) => {
      const legs = out[i].legs, a = T[t.id];
      for (const l of legs) seen.set(l.matchId, (seen.get(l.matchId) || 0) + 1);
      const kos = legs.map((l) => l.kickoff); sameKo += kos.length - new Set(kos).size;
      if (legs.length < LEGS_PER_TIER) a.short++;
      if (!legs.length) return;
      const w = legs.map((l) => won.get(`${l.matchId}|${l.key}`));
      a.legs += legs.length; a.won += w.filter(Boolean).length;
      if (legs.length === LEGS_PER_TIER) { a.combos++; if (w.every(Boolean)) a.cw++; }
    });
    for (const v of seen.values()) if (v > 1) reuse += v - 1;
  }
  const p = (a, b) => (b ? (100 * a / b).toFixed(1) : '-');
  return `${TIERS.map((t) => { const a = T[t.id]; return `${t.name} ${p(a.won, a.legs)}/${p(a.cw, a.combos)} (${a.combos})`; }).join(' | ')} | reused ${reuse}, same-kickoff pairs ${sameKo}, days ${nDays}`;
}
const variants = { current: { repair: null, spread: false }, 'repair 0': { repair: 0 }, 'repair 0.005': { repair: 0.005 }, 'repair 0.01': { repair: 0.01 }, spread: { repair: null, spread: true }, 'repair 0.005 + spread': { repair: 0.005, spread: true } };
for (const part of ['train', 'held']) {
  console.log(`\n${part} (leg hit / combo hit)`);
  for (const [k, o] of Object.entries(variants)) console.log(`${k.padEnd(22)} ${run(o, part)}`);
}
