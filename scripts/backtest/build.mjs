// Build a per-match / per-leg backtest dataset from football-data.co.uk season CSVs.
// Uses the repo's own fitXg / marketsFromXg so probabilities match production.
import fs from 'node:fs';
import { parseCsv, londonToUtc, devig, fitXg } from '../../docs/js/combo-lib.js';
import { marketsFromXg, xgFromRatings } from '../../docs/js/model.js';

const dir = new URL('./data/', import.meta.url).pathname;
const rows = [];
for (const f of fs.readdirSync(dir).sort()) {
  const [season, lg] = f.replace('.csv', '').split('-');
  for (const r of parseCsv(fs.readFileSync(dir + f, 'latin1'))) {
    if (!r.HomeTeam || r.FTHG === '') continue;
    const t = londonToUtc(r.Date, r.Time || '15:00');
    if (!t) continue;
    rows.push({ ...r, season, lg, t });
  }
}
rows.sort((a, b) => a.t - b.t);

// simple Elo from results (proxy for ClubElo), K 20, home adv 65, goal-diff multiplier
const elo = new Map();
const get = (n, lg) => elo.get(n) ?? ({ E0: 1700, SP1: 1680, I1: 1660, D1: 1660, F1: 1620, E1: 1550, P1: 1560, N1: 1560, B1: 1540, T1: 1530 }[lg] || 1480);
const num = (r, k) => { const v = Number(r[k]); return v > 1 ? v : NaN; };
const out = [];
for (const r of rows) {
  const rH = get(r.HomeTeam, r.lg), rA = get(r.AwayTeam, r.lg);
  const h = Number(r.FTHG), a = Number(r.FTAG);
  const exp = 1 / (1 + 10 ** ((rA - rH - 65) / 400));
  const s = h > a ? 1 : h === a ? 0.5 : 0;
  const gd = Math.abs(h - a), mult = gd <= 1 ? 1 : gd === 2 ? 1.5 : (11 + gd) / 8;
  elo.set(r.HomeTeam, rH + 20 * mult * (s - exp));
  elo.set(r.AwayTeam, rA - 20 * mult * (s - exp));

  const tri = (p) => devig([num(r, p + 'H'), num(r, p + 'D'), num(r, p + 'A')]);
  const two = (p) => { const v = devig([num(r, p + '>2.5'), num(r, p + '<2.5')]); return v ? v[0] : null; };
  const b365 = [num(r, 'B365H'), num(r, 'B365D'), num(r, 'B365A')];
  const bou = [num(r, 'B365>2.5'), num(r, 'B365<2.5')];
  if (b365.some((x) => !Number.isFinite(x))) continue;
  const sh = {
    bfe: tri('BFE'), avg: tri('Avg'), ps: tri('PS'),
    bfeOu: two('BFE'), avgOu: two('Avg'), psOu: devig([num(r, 'P>2.5'), num(r, 'P<2.5')])?.[0] ?? null,
  };
  const cur = { x12: sh.bfe || sh.avg, ou: sh.bfeOu ?? sh.avgOu };
  if (!cur.x12) continue;
  const fit = fitXg(cur.x12, cur.ou ?? null, 2.6);
  const mk = marketsFromXg(fit.lambda, fit.mu);
  const ah = Number(r.AHh);
  const xm = xgFromRatings(rH, rA);
  const md = marketsFromXg(xm.lambda, xm.mu);
  out.push({
    season: r.season, lg: r.lg, t: r.t, home: r.HomeTeam, away: r.AwayTeam,
    h, a, hh: r.HTHG === '' ? null : Number(r.HTHG), ha: r.HTAG === '' ? null : Number(r.HTAG),
    b365, bou, sh, cur, fit: [fit.lambda, fit.mu], ah: Number.isFinite(ah) ? ah : null,
    mk: pick(mk), md: pick(md), elo: [rH, rA],
  });
}
function pick(m) {
  return { home: m.home, draw: m.draw, away: m.away, dc1x: m.dc1x, dcx2: m.dcx2, dc12: m.dc12, o25: m.over['2.5'], btts: m.btts, h1o05: m.over1h?.['0.5'], h1o15: m.over1h?.['1.5'] };
}
fs.writeFileSync(new URL('./matches.json', import.meta.url), JSON.stringify(out));
console.log('matches', out.length, 'rows', rows.length);
