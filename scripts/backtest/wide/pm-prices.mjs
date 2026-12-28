import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
const OUT = process.env.WIDE_OUT || 'scripts/backtest/wide/out'; // run from the repo root
const L = await import(new URL('../../../docs/js/combo-lib.js', import.meta.url).href);
const M = JSON.parse(readFileSync(`${OUT}/matched.json`));
const out = {}; for (const f of readdirSync(OUT).filter((x) => /^q\d+\.json$/.test(x))) Object.assign(out, JSON.parse(readFileSync(`${OUT}/${f}`)));
const base = { ...out };
const jobs = [];
for (const [id, m] of Object.entries(M)) {
  const pub = L.comboDay(m.t).start;
  for (const mk of m.ms) {
    const keep = (mk.ty === 'totals' && mk.line <= 4.5) || (mk.ty === 'first_half_totals' && mk.line <= 2.5) || mk.ty === 'both_teams_to_score';
    if (!keep) continue;
    const tok = JSON.parse(mk.tok || '[]')[0]; if (!tok) continue;
    const k = `${id}#${mk.ty}#${mk.line ?? ''}`;
    if (k in out) continue;
    jobs.push({ k, tok, pub });
  }
}
console.log('todo', jobs.length);
const t0 = Date.now(); let i = 0, n = 0, bad = 0;
const CONC = Number(process.argv[2] || 10);
async function worker() {
  while (i < jobs.length && Date.now() - t0 < 100e3) {
    const j = jobs[i++];
    const e = Math.floor(j.pub / 1000), s = e - 12 * 3600;
    try {
      const r = await fetch(`https://data-api.polymarket.com/v2/prices-history?token_id=${j.tok}&start=${s}&end=${e}&bucket_seconds=3600`);
      if (!r.ok) { bad++; jobs.push(j); await new Promise((z) => setTimeout(z, 1500)); continue; }
      const d = await r.json();
      const all = d.data || [];
      if (all.some((p) => p.timestamp > e + 3600)) { bad++; continue; }
      const pts = all.filter((p) => p.timestamp < e && p.resolution_seconds > 0);
      const pr = pts.length ? pts[pts.length - 1].price : null; n++; if (pr != null && pr > 0.01 && pr < 0.99) out[j.k] = pr; else if (!(j.k in out)) out[j.k] = null;
    } catch { bad++; }
  }
}
await Promise.all(Array.from({ length: CONC }, worker));
const fresh = Object.fromEntries(Object.entries(out).filter(([k, v]) => v != null || !(k in base)));
writeFileSync(`${OUT}/q${Date.now()}.json`, JSON.stringify(fresh));
const v = Object.values(out).filter((x) => x != null);
console.log('done', n, 'bad', bad, 'total', Object.keys(out).length, 'nonnull', v.length, 'extreme', v.filter((x) => x <= 0.001 || x >= 0.999).length);
