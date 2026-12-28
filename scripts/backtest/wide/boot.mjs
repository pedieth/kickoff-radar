import { L, analyses, days, partOf } from './sim.mjs';
import { fitCal } from './calfit.mjs';
const pmCal = fitCal(['2324', '2425', '2526', '2627'], { prior: 100, cap: 0.05, minN: 100 });
const T = (w) => L.TIERS.map((t, i) => (i === 2 && w ? { ...t, fairPm: w } : t));
const rows = { train: [], held: [], pm: [] };
const steps = {};
for (const [id, ms] of days) {
  const part = partOf(id);
  const won = new Map(ms.flatMap((m) => Object.entries(m.legs).map(([k, l]) => [`${m.id}|${k}`, l.w])));
  const an = analyses(ms, { pm: 'synth', pmCal });
  const r = [0, 1, 0.75].map((w) => { const t = L.selectCombo(an, { seed: id, tiers: T(w) })[2]; if (w === 1) steps[t.quality] = (steps[t.quality] || 0) + 1; return t.legs.length && !t.short ? { hit: t.legs.every((l) => won.get(`${l.matchId}|${l.key}`)) ? 1 : 0, tot: t.total, pmLegs: t.legs.filter((l) => l.src === 'Polymarket').length } : null; });
  if (r.every(Boolean)) rows[part].push(r);
}
let seed = 7; const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
for (const [part, R] of Object.entries(rows)) {
  const d = R.map((r) => r[1].hit - r[0].hit), d75 = R.map((r) => r[2].hit - r[0].hit);
  const bs = []; for (let b = 0; b < 4000; b++) { let s = 0; for (let i = 0; i < d.length; i++) s += d[Math.floor(rnd() * d.length)]; bs.push(s / d.length); } bs.sort((a, b) => a - b);
  const m = (k) => (100 * R.reduce((s, r) => s + r[k].hit, 0) / R.length).toFixed(1);
  const pl = (k) => (R.reduce((s, r) => s + r[k].pmLegs, 0) / R.length).toFixed(2);
  console.log(part, R.length, 'base', m(0), 'fair1', m(1), 'fair.75', m(2), 'diff', (100 * d.reduce((a, b) => a + b, 0) / d.length).toFixed(1), '90%CI', (100 * bs[200]).toFixed(1), (100 * bs[3800]).toFixed(1), 'PM legs/pair base', pl(0), 'fair', pl(1));
}
console.log('fair1 quality steps', JSON.stringify(steps));
