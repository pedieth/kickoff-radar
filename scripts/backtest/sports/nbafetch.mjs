// node nbafetch.mjs <from YYYYMMDD> <to YYYYMMDD> <out>
import { writeFileSync, existsSync, readFileSync } from 'node:fs';
const [from, to, out] = process.argv.slice(2);
const ds = []; for (let t = Date.UTC(+from.slice(0,4), +from.slice(4,6)-1, +from.slice(6)); t <= Date.UTC(+to.slice(0,4), +to.slice(4,6)-1, +to.slice(6)); t += 86400e3) ds.push(new Date(t).toISOString().slice(0,10).replace(/-/g,''));
const j = async (u) => { for (let i=0;i<3;i++) { try { const r = await fetch(u); if (r.ok) return r.json(); } catch {} } return null; };
async function pool(items, n, fn) { let i=0; const res=[]; await Promise.all(Array.from({length:n}, async()=>{ while(i<items.length){const k=i++; res[k]=await fn(items[k]);} })); return res; }
const prev = existsSync(out) ? JSON.parse(readFileSync(out,'utf8')) : [];
const have = new Set(prev.map(g=>g.id));
const games = [];
await pool(ds, 12, async (d) => {
  const s = await j(`https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=${d}`);
  for (const e of s?.events || []) {
    const c = e.competitions[0]; if (!c.status.type.completed || have.has(e.id)) continue;
    const H = c.competitors.find(x=>x.homeAway==='home'), A = c.competitors.find(x=>x.homeAway==='away');
    games.push({ id: e.id, date: e.date, home: H.team.displayName, away: A.team.displayName, hs: +H.score, as: +A.score, ot: (c.status.period||4) > 4, season: e.season?.slug });
  }
});
await pool(games, 16, async (g) => {
  const o = await j(`https://sports.core.api.espn.com/v2/sports/basketball/leagues/nba/events/${g.id}/competitions/${g.id}/odds`);
  const it = (o?.items||[]).find(x=>/draft/i.test(x.provider?.name||'')) || (o?.items||[])[0];
  if (!it) return;
  g.prov = it.provider?.name; g.spread = it.spread; g.total = it.overUnder; g.overOdds = it.overOdds; g.underOdds = it.underOdds;
  g.hml = it.homeTeamOdds?.moneyLine; g.aml = it.awayTeamOdds?.moneyLine; g.hso = it.homeTeamOdds?.spreadOdds; g.aso = it.awayTeamOdds?.spreadOdds;
  // close lines when given
  const cl = (side, k) => it[side]?.close?.[k];
  g.hmlC = it.homeTeamOdds?.close?.moneyLine?.american ?? null;
});
const all = prev.concat(games);
writeFileSync(out, JSON.stringify(all));
console.log(out, 'new', games.length, 'withOdds', games.filter(g=>g.hml!=null).length, 'total', all.length);
