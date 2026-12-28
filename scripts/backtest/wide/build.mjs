// Export every football-data match (2022-23..2026-27, 19 leagues) with all leg keys the live pool can carry:
// grid prob (production fitXg/marketsFromXg from the sharp price), Bet365 real odds where they exist, Polymarket
// pre-publish price where we harvested it (Aug-Dec 2026), the real result, and raw row fields for context features.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
const OUT = process.env.WIDE_OUT || 'scripts/backtest/wide/out'; // run from the repo root
const L = await import(`../../../docs/js/combo-lib.js`);
const { fitXg } = L; const { marketsFromXg } = await import(`../../../docs/js/model.js`);
const dir = process.env.FD_DIR || 'scripts/backtest/data';
const pm = {}; for (const f of readdirSync(OUT).filter((x) => /^q\d+\.json$/.test(x))) Object.assign(pm, JSON.parse(readFileSync(`${OUT}/` + f)));
const out = [];
for (const f of readdirSync(dir).filter((x) => /^\d{4}-[A-Z0-9]+\.csv$/.test(x)).sort()) {
  const [s, lg] = f.replace('.csv', '').split('-');
  for (const r of L.parseCsv(readFileSync(`${dir}/${f}`, 'latin1'))) {
    if (!r.HomeTeam || r.FTHG === '' || r.FTHG == null) continue;
    const t = L.londonToUtc(r.Date, r.Time || '15:00'); if (!t) continue;
    const sh = L.sharpFromFd(r); if (!sh.x12) continue;
    const n = (k) => { const v = Number(r[k]); return v > 1 ? v : null; };
    const b = [n('B365H'), n('B365D'), n('B365A')]; if (b.some((x) => !x)) continue;
    const h = +r.FTHG, a = +r.FTAG, hh = r.HTHG === '' ? null : +r.HTHG, ha = r.HTAG === '' ? null : +r.HTAG;
    const fit = fitXg(sh.x12, sh.over25, 2.6); const mk = marketsFromXg(fit.lambda, fit.mu);
    const id = `${lg}|${r.Date}|${r.HomeTeam}|${r.AwayTeam}`;
    const q = b.map((x) => 1 / x);
    const legs = {};
    const add = (key, b365) => { const p = L.legProb(key, mk); if (p == null) return; const g = L.gradeLeg(key, { h, a }, hh == null ? null : { h: hh, a: ha }); if (g == null) return; legs[key] = { p: +p.toFixed(5), b: b365 ? +b365.toFixed(3) : null, w: g === 'won' ? 1 : 0 }; };
    add('1X2:H', b[0]); add('1X2:D', b[1]); add('1X2:A', b[2]);
    add('DC:1X', 1 / (q[0] + q[1])); add('DC:X2', 1 / (q[1] + q[2])); add('DC:12', 1 / (q[0] + q[2]));
    for (const l of ['0.5', '1.5', '2.5', '3.5', '4.5']) { const o = l === '2.5' ? n('B365>2.5') : null, u = l === '2.5' ? n('B365<2.5') : null; add(`OU:${l}:O`, o); add(`OU:${l}:U`, u); }
    for (const l of ['0.5', '1.5', '2.5']) { add(`H1OU:${l}:O`); add(`H1OU:${l}:U`); }
    add('BTTS:Y'); add('BTTS:N');
    // Polymarket price at the 09:30 UTC publish
    const P = (ty, line) => pm[`${id}#${ty}#${line}`];
    const setPm = (key, pr) => { if (legs[key] && pr != null && pr > 0.005 && pr < 0.995) legs[key].pm = +(1 / pr).toFixed(3); };
    for (const l of [0.5, 1.5, 2.5, 3.5, 4.5]) { const pr = P('totals', l); if (pr != null) { setPm(`OU:${l.toFixed(1)}:O`, pr); setPm(`OU:${l.toFixed(1)}:U`, 1 - pr); } }
    for (const l of [0.5, 1.5, 2.5]) { const pr = P('first_half_totals', l); if (pr != null) { setPm(`H1OU:${l.toFixed(1)}:O`, pr); setPm(`H1OU:${l.toFixed(1)}:U`, 1 - pr); } }
    { const pr = P('both_teams_to_score', ''); if (pr != null) { setPm('BTTS:Y', pr); setPm('BTTS:N', 1 - pr); } }
    out.push({ id, s, lg, t, home: r.HomeTeam, away: r.AwayTeam, h, a, hh, ha, x12: sh.x12, o25: sh.over25, xg: [fit.lambda, fit.mu], legs,
      bo: [n('B365H'), n('B365D'), n('B365A')], ref: r.Referee || '', hs: +r.HS || null, as: +r.AS || null, hst: +r.HST || null, ast: +r.AST || null });
  }
}
writeFileSync(`${OUT}/all.json`, JSON.stringify(out));
console.log(out.length, 'with pm', out.filter((m) => Object.values(m.legs).some((l) => l.pm)).length);
