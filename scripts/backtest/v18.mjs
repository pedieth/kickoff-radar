// v18 backtest (2026-12-31): Polymarket as the pick universe, with and without Polymarket-only matches.
// Days 2026-10-01..2026-12-27 (Polymarket's price history for these fixtures starts in October).
//   v17 pool          : the wide pool (football-data 19 leagues, Bet365 + real Polymarket prices), every match
//   v18, no PM-only   : the same, only matches Polymarket listed (pmh/matched.json)
//   v18 + PM-only     : plus every other Polymarket soccer fixture of the day (not in football-data), priced at its
//                       last Polymarket price before the 09:30 UTC publish, analysed by production analyseMatch (no
//                       summary, no model), graded from Polymarket's own resolution; no independent support
// Support as in v17.mjs (no form data in the backtest): football-data legs pass, Polymarket-only legs never do.
// League cap: historic Polymarket fixtures carry no league name, so each one counts as its own competition (lenient).
// Run (repo root): WIDE_OUT=<dir with all.json> PMH=<dir with matched.json, ev-*.json, v18/fixtures.json, v18/prices.json>
//   node scripts/backtest/v18.mjs
import { readFileSync } from 'node:fs';
const S = await import('./wide/sim.mjs');
const L = S.L;
const PMH = process.env.PMH || 'scripts/backtest/wide/out';
const FROM = '2026-10-01', TO = '2026-12-27';
const listed = new Set(Object.keys(JSON.parse(readFileSync(`${PMH}/matched.json`))));
const F = JSON.parse(readFileSync(`${PMH}/v18/fixtures.json`));
const P = JSON.parse(readFileSync(`${PMH}/v18/prices.json`));

const resOf = (op) => { const [a, b] = JSON.parse(op).map(Number); return a === 1 && b === 0 ? 'yes' : a === 0 && b === 1 ? 'no' : 'void'; };
const pmDays = new Map();
let nFix = 0;
for (const f of F) {
  const cd = L.comboDay(f.t);
  if (f.t < cd.start || f.t >= cd.picksEnd || cd.id < FROM || cd.id > TO) continue;
  const [home, away] = f.title.split(/\s+vs\.?\s+/i);
  const slim = f.ms.map((m) => {
    const p = P[JSON.parse(m.tok)[0]];
    return { type: m.ty, title: m.ti, line: m.line ?? null, outcomes: m.out, price: p ?? null, eventId: f.id, eventTitle: f.title, kickoff: f.t, res: resOf(m.op) };
  });
  if (!slim.some((m) => m.price != null)) continue;
  const match = { id: f.id, source: 'polymarket', league: { id: `pm:${f.id}`, name: 'Polymarket', order: 999, top: false }, home: { name: home, short: home }, away: { name: away, short: away }, kickoff: f.t, state: 'pre', statusName: '' };
  const a = L.analyseMatch({ match, summary: null, sharp: null, pm: L.pmOffers(slim, home, away), fpl: null, elo: null, weather: null, learned: null, h2: null });
  if (!a?.legs.length) continue;
  const won = new Map(a.legs.map((l) => [l.key, L.pmLegResult(l.key, slim, home, away)]));
  nFix++;
  if (!pmDays.has(cd.id)) pmDays.set(cd.id, []);
  pmDays.get(cd.id).push({ a: { ...a, pmOnly: true }, won });
}

const support = (l) => !l.a?.pmOnly;
function run({ onlyListed = false, pmOnly = false } = {}) {
  const res = L.TIERS.map((t) => ({ name: t.name, days: 0, n: 0, w: 0, v: 0, odds: 0, ret: 0, pmLegs: 0, pn: 0, pw: 0, fill: {} }));
  for (const [id, ms0] of S.days) {
    if (id < FROM || id > TO) continue;
    const ms = onlyListed ? ms0.filter((m) => listed.has(m.id)) : ms0;
    const won = new Map(ms.flatMap((m) => Object.entries(m.legs).map(([k, l]) => [`${m.id}|${k}`, l.w ? 'won' : 'lost'])));
    const an = S.analyses(ms, { pm: 'synth' });
    if (pmOnly) for (const x of pmDays.get(id) || []) { an.push(x.a); for (const [k, r] of x.won) won.set(`${x.a.match.id}|${k}`, r); }
    const out = L.selectCombo(an, { seed: id, support });
    out.forEach((t, i) => {
      const a = res[i]; a.days++;
      if (t.fill) a.fill[t.fill] = (a.fill[t.fill] || 0) + 1;
      if (!t.legs.length || t.short) return;
      const r = t.legs.map((l) => won.get(`${l.matchId}|${l.key}`));
      if (r.some((x) => x == null)) return; // unresolved market: not counted
      a.pmLegs += t.legs.filter((l) => String(l.matchId).startsWith('pm-')).length;
      const live = t.legs.filter((l, j) => r[j] !== 'void');
      if (!live.length) { a.v++; return; }
      const odds = live.reduce((p, l) => p * l.odds, 1);
      a.n++; a.odds += odds;
      const hasPm = t.legs.some((l) => String(l.matchId).startsWith('pm-'));
      if (hasPm) a.pn++;
      if (r.every((x) => x !== 'lost')) { a.w++; a.ret += odds; if (hasPm) a.pw++; }
    });
  }
  return res;
}
const f1 = (x) => x.toFixed(1);
const row = (a) => `${a.name} ${a.n ? f1(100 * a.w / a.n) : '-'}% @${a.n ? (a.odds / a.n).toFixed(2) : '-'} ROI ${a.n ? f1(100 * (a.ret / a.n - 1)) : '-'}% (${a.n}/${a.days}${a.pmLegs ? `, ${a.pmLegs} PM-only legs; tickets with one: ${a.pw}/${a.pn}` : ''})`;
console.log(`days ${FROM}..${TO}; Polymarket-only fixtures priced in the pick windows: ${nFix}`);
for (const [name, o] of Object.entries({ 'v17 pool (all football-data matches)': {}, 'v18, Polymarket-listed only, no PM-only': { onlyListed: true }, 'v18 + PM-only matches': { onlyListed: true, pmOnly: true }, 'v17 pool + PM-only matches': { pmOnly: true } })) {
  const r = run(o);
  console.log(`\n${name}\n  ${r.map(row).join(' | ')}\n  fill: ${r.map((a) => `${a.name} ${JSON.stringify(a.fill)}`).join(' ')}`);
}
