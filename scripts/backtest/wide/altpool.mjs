// v24 ablation: alternative-basis pools. Run (repo root): WIDE_OUT=<v17 pool> V24_POOLS=<dir with alt.json from altsrc.py>
//   node scripts/backtest/wide/altpool.mjs <name> <basis order, e.g. PS,Avg,BFE0> [direct]
// variant pools: prob basis from another price source (PS = Pinnacle pre-closing, Avg = market average), optional
// direct de-vigged 1X2 / DC instead of the goal grid. Prices (b, pm) and results unchanged.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
const REPO = new URL('../../../', import.meta.url).pathname.replace(/\/$/, '');
const L = await import(`${REPO}/docs/js/combo-lib.js`);
const { marketsFromXg } = await import(`${REPO}/docs/js/model.js`);
const D = JSON.parse(readFileSync(`${process.env.WIDE_OUT || 'scripts/backtest/wide/out'}/all.json`));
const alt = JSON.parse(readFileSync(`${process.env.V24_POOLS}/alt.json`));
const [name, order, direct] = [process.argv[2], process.argv[3].split(','), process.argv[4] === 'direct'];
let used = {};
const out = D.map((m) => {
  const a = alt[m.id] || {};
  let x12 = null, o25 = null, src = null;
  for (const s of order) { if (s === 'BFE0') { x12 = m.x12; o25 = m.o25; src = s; break; } if (a['x12_' + s]) { x12 = a['x12_' + s]; o25 = a['o25_' + s] ?? a.o25_Avg ?? m.o25; src = s; break; } }
  if (!x12) { x12 = m.x12; o25 = m.o25; src = 'BFE0'; }
  used[src] = (used[src] || 0) + 1;
  const fit = L.fitXg(x12, o25, 2.6); const mk = marketsFromXg(fit.lambda, fit.mu);
  const legs = {};
  for (const [k, l] of Object.entries(m.legs)) {
    let p = L.legProb(k, mk);
    if (direct) {
      const [H, Dr, A] = x12;
      p = { '1X2:H': H, '1X2:D': Dr, '1X2:A': A, 'DC:1X': H + Dr, 'DC:X2': Dr + A, 'DC:12': H + A }[k] ?? p;
      if (k === 'OU:2.5:O') p = o25; if (k === 'OU:2.5:U') p = 1 - o25;
    }
    legs[k] = { ...l, p: +p.toFixed(5), p0: l.p };
  }
  return { ...m, legs };
});
mkdirSync(`${process.env.V24_POOLS}/${name}`, { recursive: true });
writeFileSync(`${process.env.V24_POOLS}/${name}/all.json`, JSON.stringify(out));
console.log(name, used);
