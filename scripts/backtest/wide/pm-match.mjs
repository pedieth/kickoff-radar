import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
const OUT = process.env.WIDE_OUT || 'scripts/backtest/wide/out'; // run from the repo root
const L = await import(`../../../docs/js/combo-lib.js`);
const { teamSim } = await import(`../../../docs/js/today-lib.js`);
const dir = process.env.FD_DIR || 'scripts/backtest/data';
const fd = [];
for (const f of readdirSync(dir).filter((x) => x.startsWith('2627-'))) {
  const lg = f.slice(5, -4);
  for (const r of L.parseCsv(readFileSync(`${dir}/${f}`, 'latin1'))) { if (!r.HomeTeam || r.FTHG === '') continue; const t = L.londonToUtc(r.Date, r.Time || '15:00'); if (t) fd.push({ lg, r, t, id: `${lg}|${r.Date}|${r.HomeTeam}|${r.AwayTeam}` }); }
}
const evs = [];
for (const m of ['08', '09', '10', '11', '12']) evs.push(...JSON.parse(readFileSync(`${OUT}/ev-${m}.json`)).ev);
// index pm events by kickoff hour
const byT = new Map();
for (const e of evs) {
  const base = e.title.replace(/\s*-\s*More Markets$/i, '');
  const p = base.split(/\s+vs\.?\s+/i); if (p.length !== 2) continue;
  const gt = e.ms.find((x) => x.gt)?.gt; if (!gt) continue;
  const t = Date.parse(gt.replace(' ', 'T').replace(/\+00$/, 'Z')); if (!t) continue;
  const k = Math.round(t / 3600e3);
  for (const kk of [k - 1, k, k + 1]) { if (!byT.has(kk)) byT.set(kk, []); byT.get(kk).push({ e, h: p[0], a: p[1], t }); }
}
const out = {}; let hit = 0;
for (const m of fd) {
  const c = byT.get(Math.round(m.t / 3600e3)) || [];
  const ok = c.filter((x) => Math.abs(x.t - m.t) <= 2 * 3600e3 && teamSim(x.h, m.r.HomeTeam) > 0 && teamSim(x.a, m.r.AwayTeam) > 0);
  if (!ok.length) continue;
  hit++;
  const ms = [];
  const seen = new Set();
  for (const x of ok) for (const mk of x.e.ms) { const key = mk.ty + '|' + mk.line + '|' + mk.ti; if (seen.has(key)) continue; seen.add(key); ms.push(mk); }
  out[m.id] = { t: m.t, ms };
}
console.log('fd', fd.length, 'matched', hit);
const byLg = {}; for (const id of Object.keys(out)) { const lg = id.split('|')[0]; byLg[lg] = (byLg[lg] || 0) + 1; } console.log(byLg);
writeFileSync(`${OUT}/matched.json`, JSON.stringify(out));
