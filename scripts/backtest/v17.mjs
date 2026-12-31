// v17 backtest (2026-12-31): v16 selection (legacy) vs v17 fill order, on the wide pool (scripts/backtest/wide/sim.mjs:
// football-data 19 leagues 2023-24..2026-27, Bet365 + real / modelled Polymarket prices), time split
// train 2023-24 + 2024-25, held out 2025-07..2026-08-06, real Polymarket prices 2026-08-07..2026-12.
// Per tier: combo hit @ avg total odds, flat-stake ROI at the offered price, tickets, and the fill rungs used.
// Run (repo root): WIDE_OUT=<dir with all.json> node scripts/backtest/v17.mjs
const S = await import('./wide/sim.mjs');
const L = S.L;
const NEW = ['OU:3.5:U', 'H1OU:1.5:U', 'H1OU:0.5:U'];
export const WIDE_MARKETS = new Set([...L.ALLOWED_MARKETS, ...NEW]);
const parts = ['train', 'held', 'pm'];
export function runV(sel, { pm = 'synth' } = {}) {
  const res = {};
  for (const [id, ms] of S.days) {
    const part = S.partOf(id); if (!parts.includes(part)) continue;
    const keys = [part, ...(part !== 'train' ? ['heldall'] : [])];
    const won = new Map(ms.flatMap((m) => Object.entries(m.legs).map(([k, l]) => [`${m.id}|${k}`, l.w])));
    const out = L.selectCombo(S.analyses(ms, { pm }), { seed: id, support: () => true, ...sel });
    for (const pk of keys) {
      res[pk] ||= L.TIERS.map((t) => ({ name: t.name, days: 0, n: 0, w: 0, odds: 0, ret: 0, fill: {}, lg: 0, reuse: 0 }));
      const seen = new Map();
      out.forEach((t, i) => {
        const a = res[pk][i]; a.days++;
        if (t.fill) a.fill[t.fill] = (a.fill[t.fill] || 0) + 1;
        if (!t.legs.length || t.short) return;
        const w = t.legs.map((l) => won.get(`${l.matchId}|${l.key}`));
        a.n++; a.odds += t.total; if (w.every(Boolean)) { a.w++; a.ret += t.total; }
        for (const l of t.legs) { if (seen.has(l.matchId)) a.reuse++; seen.set(l.matchId, 1); }
      });
    }
  }
  return res;
}
const f1 = (x) => x.toFixed(1);
export const fmtRow = (a) => `${a.name} ${a.n ? f1(100 * a.w / a.n) : '-'}% @${a.n ? (a.odds / a.n).toFixed(2) : '-'} ROI ${a.n ? f1(100 * (a.ret / a.n - 1)) : '-'}% (${a.n}/${a.days})`;
/** phi between the outcomes of two markets on the same match, from final and half-time scores (LOW_CORR source):
 *  node scripts/backtest/v17.mjs --corr  prints every pair of whitelisted-or-candidate keys with |phi| <= 0.10. */
export function corrTable(D, keys) {
  const won = (m, k) => {
    const [f, x, y] = k.split(':'); const h = m.h, a = m.a, t = h + a, t1 = m.hh + m.ha;
    if (f === '1X2') return x === 'H' ? h > a : x === 'A' ? a > h : h === a;
    if (f === 'DC') return x === '1X' ? h >= a : x === 'X2' ? a >= h : h !== a;
    if (f === 'BTTS') return (h > 0 && a > 0) === (x === 'Y');
    if (f === 'AH') return y === 'H' ? h - a > -Number(x) : a - h > -Number(x);
    const g = f === 'OU' ? t : f === 'H1OU' ? t1 : t - t1;
    return (g > Number(x)) === (y === 'O');
  };
  const rows = D.filter((m) => m.s !== '2223' && Number.isFinite(m.hh) && Number.isFinite(m.ha));
  const out = {};
  for (let i = 0; i < keys.length; i++) for (let j = i + 1; j < keys.length; j++) {
    let n = 0, sa = 0, sb = 0, sab = 0;
    for (const m of rows) { const A = +won(m, keys[i]), B = +won(m, keys[j]); n++; sa += A; sb += B; sab += A * B; }
    const pa = sa / n, pb = sb / n;
    out[[keys[i], keys[j]].sort().join('|')] = (sab / n - pa * pb) / Math.sqrt(pa * (1 - pa) * pb * (1 - pb));
  }
  return { n: rows.length, phi: out };
}
if (process.argv.includes('--corr')) {
  const { readFileSync } = await import('node:fs');
  const D = JSON.parse(readFileSync(`${process.env.WIDE_OUT || 'scripts/backtest/wide/out'}/all.json`));
  const keys = [...WIDE_MARKETS];
  const { n, phi } = corrTable(D, keys);
  const low = Object.entries(phi).filter(([k, v]) => { const [a, b] = k.split('|'); return a.split(':')[0] !== b.split(':')[0] && Math.abs(v) <= L.REUSE_MAX_CORR; }).map(([k]) => k).sort();
  console.log(`${n} matches; LOW_CORR (${low.length}):`, JSON.stringify(low));
  console.log('same as combo-lib LOW_CORR:', low.length === L.LOW_CORR.size && low.every((k) => L.LOW_CORR.has(k)));
  process.exit(0);
}
if (import.meta.url === `file://${process.argv[1]}`) {
  const V = {
    'v16 (before)': { legacy: true },
    'v17': {},
    'v17 + under 3.5, 1st half under 0.5 / 1.5': { markets: WIDE_MARKETS },
    'v17, no league cap': { leagueCap: 0 },
    'v17, league cap 3': { leagueCap: 3 },
    'v17, no league cap, matches may repeat freely (oneMatch off)': { leagueCap: 0, oneMatch: false },
    'v17 + under 3.5 only': { markets: new Set([...L.ALLOWED_MARKETS, 'OU:3.5:U']) },
    'v17 + 1st half under 1.5 only': { markets: new Set([...L.ALLOWED_MARKETS, 'H1OU:1.5:U']) },
  };
  for (const [name, sel] of Object.entries(V)) {
    const r = runV(sel);
    console.log(`\n${name}`);
    for (const p of [...parts, 'heldall']) console.log(`  ${p.padEnd(7)} ${r[p].map(fmtRow).join(' | ')}`);
    if (!sel.legacy) console.log(`  fill rungs (all parts): ${r.train.map((a, i) => `${a.name} ${JSON.stringify(Object.fromEntries(Object.entries(a.fill).map(([k, v]) => [k, v + (r.heldall[i].fill[k] || 0)])))}`).join(' ')}`);
  }
}
