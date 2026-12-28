import { readFileSync } from 'node:fs';
const OUT = process.env.WIDE_OUT || 'scripts/backtest/wide/out'; // run from the repo root
const D = JSON.parse(readFileSync(`${OUT}/all.json`)).filter((m) => m.s !== '2223');
export const bucket = (p) => Math.min(9, Math.floor(p * 10));
/** per key x prob-decile shift: sum(w - p) / (n + prior), capped */
export function fitCal(seasons, { prior = 300, cap = 0.03, minN = 200, keys = null } = {}) {
  const acc = {};
  for (const m of D) { if (!seasons.includes(m.s)) continue; for (const [k, l] of Object.entries(m.legs)) { if (keys && !keys.test(k)) continue; const c = `${k}|${bucket(l.p)}`; (acc[c] ||= [0, 0]); acc[c][0]++; acc[c][1] += l.w - l.p; } }
  const out = {};
  for (const [c, [n, r]] of Object.entries(acc)) if (n >= minN) { const v = Math.max(-cap, Math.min(cap, r / (n + prior))); if (Math.abs(v) >= 0.002) out[c] = Math.round(v * 1000) / 1000; }
  return out;
}
export const calAdj = (cal) => (key, p) => p + (cal[`${key}|${bucket(p)}`] || 0);
