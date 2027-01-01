// Tier backtest on the wide pool. Production selectCombo; legs = Bet365 real (1X2, DC derived, OU 2.5) + Polymarket
// (OU 0.5-4.5, 1st half 0.5-2.5, BTTS): real pre-publish price in Aug-Dec 2026 ('real'), else synthetic.
import { readFileSync } from 'node:fs';
const OUT = process.env.WIDE_OUT || 'scripts/backtest/wide/out'; // run from the repo root
const R = process.env.LIB || new URL('../../../docs/js/combo-lib.js', import.meta.url).href;
export const L = await import(R);
const D = JSON.parse(readFileSync(`${OUT}/all.json`)).filter((m) => m.s !== '2223');
export const FEAT = (() => { try { return JSON.parse(readFileSync(`${OUT}/feat.json`)); } catch { return {}; } })();
const LG_ORDER = Object.fromEntries(['E0', 'SP1', 'I1', 'D1', 'F1', 'E1', 'N1', 'P1', 'B1', 'T1', 'SC0', 'I2', 'D2', 'SP2', 'F2', 'E2', 'E3', 'SC1', 'G1'].map((l, i) => [l, i]));
// PM vs grid shift per key in Aug-Dec 2026 (mean pm - grid), used to price synthetic PM legs
export const PM_SHIFT = { 'H1OU:0.5:O': 0.0112, 'H1OU:0.5:U': -0.0112, 'H1OU:1.5:O': -0.023, 'H1OU:1.5:U': 0.023, 'OU:0.5:O': 0.0109, 'OU:0.5:U': -0.011, 'OU:1.5:O': -0.011, 'OU:1.5:U': 0.011, 'OU:4.5:O': -0.004, 'OU:4.5:U': 0.004, 'BTTS:Y': -0.002, 'BTTS:N': 0.002 };
const PM_KEYS = /^(OU|H1OU|BTTS)/;
const h01 = (s) => (L.hash32(s) >>> 0) / 4294967296;
export const PM_ERA = Date.UTC(2026, 7, 7);
/** opts.pm: 'real' (PM-era prices only, other days no PM legs), 'synth' (real where present, synthetic elsewhere for
 *  60% of matches), 'none' (Bet365 only = the old backtest). opts.adj(key, p, m) -> prob. opts.keep(leg, m) -> bool. */
export function analyses(ms, opts) {
  return ms.map((m) => {
    const legs = [];
    const realEra = m.t >= PM_ERA;
    const synthOk = !realEra && h01(`pm|${m.id}`) < 0.6;
    for (const [key, l] of Object.entries(m.legs)) {
      const offers = [];
      if (l.b) offers.push({ odds: l.b, src: 'Bet365' });
      // v23 (opts.pmMl): live Polymarket lists every pool match's moneyline, so 1X2 and DC (the moneyline's No side)
      // are offered at a Polymarket price too (no history kept: modelled at the de-vigged chance, 0.5c ticks) and that
      // price wins over Bet365 (combo-lib PM_FIRST)
      if (opts.pmMl && /^(1X2|DC):/.test(key) && (realEra ? Object.values(m.legs).some((x) => x.pm) : synthOk)) {
        const q = Math.round((l.p0 ?? l.p) * 200) / 200; // p0: the Betfair-basis grid of an alt pool (v24), prices stay tied to it
        if (q > 0.01 && q < 0.99) { offers.length = 0; offers.push({ odds: 1 / q, src: 'Polymarket' }); }
      }
      if (opts.pm !== 'none' && PM_KEYS.test(key)) {
        if (l.pm) offers.push({ odds: l.pm, src: 'Polymarket' });
        else if (opts.pm === 'synth' && synthOk) { const q = Math.round(((l.p0 ?? l.p) + (opts.pmCal ? (opts.pmCal[`${key}|${Math.min(9, Math.floor(l.p * 10))}`] || 0) : (PM_SHIFT[key] || 0))) * 200) / 200; if (q > 0.01 && q < 0.99) offers.push({ odds: 1 / q, src: 'Polymarket' }); }
      }
      if (!offers.length) continue;
      const off = offers.reduce((a, b) => (b.odds < a.odds ? b : a));
      const odds = Math.round(off.odds * 100) / 100;
      let p = opts.adj ? opts.adj(key, l.p, m, off) : l.p;
      p = Math.max(0.01, Math.min(0.99, p));
      const leg = { key, odds, src: off.src, prob: p, market: p, model: null, injury: 0, move: 0, weather: 0, learn: 0, ev: p * odds - 1, reason: '', won: l.w };
      if (opts.keep && !opts.keep(leg, m)) continue;
      legs.push(leg);
    }
    return { match: { id: m.id, league: { id: m.lg, name: m.lg, order: LG_ORDER[m.lg] ?? 99 }, home: { name: m.home, short: m.home }, away: { name: m.away, short: m.away }, kickoff: m.t }, st: null, inj: { home: null, away: null }, wx: null, legs };
  });
}
export const days = new Map();
for (const m of D) { const cd = L.comboDay(m.t); if (m.t < cd.start || m.t >= cd.picksEnd) continue; if (!days.has(cd.id)) days.set(cd.id, []); days.get(cd.id).push(m); }
export const partOf = (id) => (id >= '2026-08-07' ? 'pm' : id >= '2025-07-01' ? 'held' : 'train');
/** run -> {part: [{name, n, w, odds, ret, pr, mk:{market:count}}]} */
export function run(opts, { tiers = L.TIERS, parts = ['train', 'held', 'pm'], season = false } = {}) {
  const res = {};
  for (const [id, ms] of days) {
    const part = partOf(id); if (!parts.includes(part)) continue;
    const keys = season ? [part, `s${ms[0].s}`] : [part];
    if (part === 'pm') keys.push('heldall'); if (part === 'held') keys.push('heldall');
    const won = new Map(ms.flatMap((m) => Object.entries(m.legs).map(([k, l]) => [`${m.id}|${k}`, l.w])));
    const out = L.selectCombo(analyses(ms, opts), { seed: id, tiers, support: () => true }); // no form data here: v12 support check not testable
    for (const pk of keys) {
      res[pk] ||= tiers.map((t) => ({ name: t.name, n: 0, w: 0, odds: 0, ret: 0, pr: 0, mk: {}, pmLegs: 0 }));
      out.forEach((t, i) => {
        if (!t.legs.length || t.short) return;
        const a = res[pk][i]; const w = t.legs.map((l) => won.get(`${l.matchId}|${l.key}`));
        a.n++; a.odds += t.total; a.pr += t.prob; if (w.every(Boolean)) { a.w++; a.ret += t.total; }
        for (const l of t.legs) { const mk = l.key.replace(/:[^:]*$/, '').replace(/^(1X2|DC):.*/, '$1'); a.mk[l.key] = (a.mk[l.key] || 0) + 1; if (l.src === 'Polymarket') a.pmLegs++; }
      });
    }
  }
  return res;
}
export const fmtT = (a) => `${a.name} ${a.n ? (100 * a.w / a.n).toFixed(1) : '-'}%@${a.n ? (a.odds / a.n).toFixed(2) : '-'} R${a.n ? (100 * (a.ret / a.n - 1)).toFixed(0) : '-'} (${a.n})`;
export const fmt = (res, parts = ['train', 'held', 'pm']) => parts.filter((p) => res[p]).map((p) => `  ${p.padEnd(7)} ${res[p].map(fmtT).join(' | ')}`).join('\n');
