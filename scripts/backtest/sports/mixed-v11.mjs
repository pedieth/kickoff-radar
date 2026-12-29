// Mixed sports v11 (2026-12-29): does letting gated NBA moneyline / tennis match winner legs into the 2-leg tiers
// (combo-lib otherLegOk + clearlyBetter, football first) raise or lower each tier's combo hit rate?
// Football: football-data.co.uk days as in two-legs.mjs. Other sports: bt/sports/other.json (build_other.py: tennis-data
// Pinnacle de-vigged else market average; ESPN NBA DraftKings moneyline de-vigged). Production prices NBA and tennis
// at the Polymarket mid (tennis Polymarket only), so the leg is modelled at that fair price: prob = de-vigged sharp
// chance, odds = 2-decimal 1 / prob (EV about 0), sharpSrc Polymarket. Variant "book" offers the DraftKings / Bet365
// price instead (DraftKings-only NBA can never pass EV >= 0). Key-player injuries have no free history: doubt = false.
// Void legs (retirement, walkover) count as a push, as tierResult does.
// Run: node scripts/backtest/sports/mixed-v11.mjs <football-data dir> <other.json>
import { readFileSync } from 'node:fs';
import * as L from '../../../docs/js/combo-lib.js';

const fdDir = process.argv[2] || '/workspace/work/kickoff/bt-data';
const otherPath = process.argv[3] || '/workspace/work/kickoff/bt/sports/other.json';
process.argv[2] = fdDir; // two-legs.mjs reads its data dir from argv[2]
const { days } = await import('../two-legs.mjs');
const HELD = '2025-07-01';
const LG_ORDER = Object.fromEntries(['E0', 'SP1', 'I1', 'D1', 'F1', 'E1', 'N1', 'P1', 'B1', 'T1', 'SC0', 'I2', 'D2', 'SP2', 'F2', 'E2', 'E3', 'SC1', 'G1'].map((l, i) => [l, i]));
const footAn = (ms) => ms.map((m) => ({
  match: { id: m.id, league: { id: m.lg, name: m.lg, order: LG_ORDER[m.lg] ?? 99 }, home: { name: m.home, short: m.home }, away: { name: m.away, short: m.away }, kickoff: m.t },
  legs: m.legs.map((l) => ({ key: l.key, odds: l.odds, src: 'Bet365', prob: l.p, market: l.p, model: null, injury: 0, move: 0, weather: 0, learn: 0, ev: l.p * l.odds - 1, reason: '' })),
}));

const O = JSON.parse(readFileSync(otherPath, 'utf8'));
const r2 = (x) => Math.round(x * 100) / 100;
function otherDays(variant) {
  const out = new Map(), won = new Map();
  O.forEach((m, i) => {
    const sport = m.sport === 'nba' ? 'basketball' : 'tennis';
    const cd = L.comboDay(m.t);
    if (m.t < cd.start || m.t >= cd.picksEnd) return;
    const id = `${sport === 'basketball' ? 'nba' : 'ten'}:${i}`;
    const legs = [];
    m.legs.forEach((l, j) => {
      let key;
      if (sport === 'basketball') { if (l.mt2 !== 'NBA:ML') return; key = l.key === 'ML:H' ? 'BML:H' : 'BML:A'; } else key = j === 0 ? 'TML:H' : 'TML:A';
      const p = l.pm;
      if (!(p > 0 && p < 1)) return;
      const odds = variant === 'book' ? l.odds : r2(1 / p);
      if (!(odds > 1)) return;
      legs.push({ key, odds, src: variant === 'book' ? (sport === 'basketball' ? 'DraftKings' : 'Bet365') : 'Polymarket', prob: p, market: p, model: null, injury: 0, move: 0, weather: 0, learn: 0, ev: p * odds - 1, reason: '', f: {} });
      won.set(`${id}|${key}`, l.won);
    });
    if (legs.length < 2) return;
    const a = { sport, sharpSrc: variant === 'book' && sport === 'basketball' ? 'DraftKings' : 'Polymarket', doubt: false,
      match: { id, sport, league: { id: m.lg, name: m.lg, order: sport === 'basketball' ? 1 : 2 }, home: { name: `${id}h`, short: 'H' }, away: { name: `${id}a`, short: 'A' }, kickoff: m.t }, legs };
    if (!out.has(cd.id)) out.set(cd.id, []);
    out.get(cd.id).push(a);
  });
  return { byDay: out, won };
}

const names = L.TIERS.map((t) => t.name);
function run(otherTiers, variant, part, oth) {
  const T = names.map((name) => ({ name, combos: 0, cw: 0, odds: 0, mixed: 0, mw: 0, nba: 0, ten: 0 }));
  const per = new Map();
  for (const [id, ms] of days) {
    if ((id >= HELD) !== (part === 'held')) continue;
    const won = new Map(ms.flatMap((m) => m.legs.map((l) => [`${m.id}|${l.key}`, l.won])));
    const an = [...footAn(ms), ...(otherTiers ? oth.byDay.get(id) || [] : [])];
    const out = L.selectCombo(an, { seed: id, otherFrom: '0000-00-00', otherTiers: otherTiers || {} });
    out.forEach((t, i) => {
      const a = T[i];
      if (!t.legs.length || t.short) return;
      const res = t.legs.map((l) => { const w = l.sport ? oth.won.get(`${l.matchId}|${l.key}`) : won.get(`${l.matchId}|${l.key}`); return w == null ? 'void' : w ? 'won' : 'lost'; });
      const hit = !res.includes('lost');
      a.combos++; a.odds += t.total; if (hit) a.cw++;
      if (t.mixed) { a.mixed++; if (hit) a.mw++; a.nba += t.legs.filter((l) => l.sport === 'basketball').length; a.ten += t.legs.filter((l) => l.sport === 'tennis').length; }
      per.set(`${id}|${i}`, hit);
    });
  }
  return { T, per };
}
const pct = (a, b) => (b ? (100 * a / b).toFixed(1) : '-');
const fmt = (T) => T.map((a) => `${a.name} ${pct(a.cw, a.combos)}% @${a.combos ? (a.odds / a.combos).toFixed(2) : '-'} (${a.combos}${a.mixed ? `, mixed ${a.mixed} hit ${pct(a.mw, a.mixed)}% nba ${a.nba} ten ${a.ten}` : ''})`).join(' | ');

/** Same days as football only (tier filled in both): hit before -> after, plus days only the mixed run filled. */
function matched(base, r) {
  return names.map((n, i) => {
    let k = 0, b = 0, a = 0, x = 0, xw = 0;
    for (const [key, hit] of r.per) {
      if (!key.endsWith(`|${i}`)) continue;
      if (base.per.has(key)) { k++; b += base.per.get(key); a += hit; } else { x++; xw += hit; }
    }
    return `${n} ${pct(b, k)} -> ${pct(a, k)} (${k}${x ? `, +${x} days ${pct(xw, x)}%` : ''})`;
  }).join(' | ');
}
const ALL = (s) => ({ banker: s, value: s, bold: s, wild: s });
const configs = [
  ['tennis, all tiers', ALL(['tennis'])],
  ['NBA, all tiers', ALL(['basketball'])],
  ['both, all tiers', ALL(['tennis', 'basketball'])],
];
for (const variant of (process.env.VARIANTS || 'pm,book').split(',').filter(Boolean)) {
  const oth = otherDays(variant);
  console.log(`\n=== variant ${variant} ===`);
  for (const part of ['train', 'held']) {
    const base = run(null, variant, part, oth);
    console.log(`\n[${part}] football only (v10):  ${fmt(base.T)}`);
    for (const [lab, cfg] of configs) {
      const r = run(cfg, variant, part, oth);
      console.log(`[${part}] ${lab.padEnd(18)}:  ${fmt(r.T)}`);
      console.log(`[${part}] ${''.padEnd(18)}   matched days: ${matched(base, r)}`);
    }
  }
}
// optional: a config given as JSON in MIX_CFG, e.g. '{"banker":["tennis"],"wild":["basketball"]}'
if (process.env.MIX_CFG) {
  const cfg = JSON.parse(process.env.MIX_CFG);
  const oth = otherDays('pm');
  for (const part of ['train', 'held']) {
    const base = run(null, 'pm', part, oth), r = run(cfg, 'pm', part, oth);
    console.log(`[${part}] MIX_CFG ${process.env.MIX_CFG}: ${fmt(r.T)}\n   matched days: ${matched(base, r)}`);
  }
}
