import { writeFileSync, existsSync, readFileSync } from 'node:fs';
const [from, to, out] = process.argv.slice(2);
let st = existsSync(out) ? JSON.parse(readFileSync(out)) : { cursor: null, ev: [], done: false };
const T = new Set(['moneyline', 'totals', 'first_half_totals', 'both_teams_to_score']);
const t0 = Date.now();
while (!st.done && Date.now() - t0 < 105e3) {
  const q = new URLSearchParams({ limit: '100', tag_id: '100350', closed: 'true', end_date_min: from, end_date_max: to });
  if (st.cursor) q.set('after_cursor', st.cursor);
  let j;
  try { const r = await fetch(`https://gamma-api.polymarket.com/events/keyset?${q}`, { headers: { 'accept-encoding': 'gzip' } }); j = await r.json(); } catch (e) { console.log('fetch err', e.message); continue; }
  if (!j.events) { console.log('err', JSON.stringify(j).slice(0, 300)); break; }
  for (const e of j.events) {
    const ms = (e.markets || []).filter((m) => T.has(m.sportsMarketType)).map((m) => ({ ty: m.sportsMarketType, ti: m.groupItemTitle, line: m.line, op: m.outcomePrices, out: m.outcomes, tok: m.clobTokenIds, gt: m.gameStartTime, vol: m.volumeNum }));
    if (ms.length) st.ev.push({ id: e.id, title: e.title, ms });
  }
  st.cursor = j.next_cursor; if (!st.cursor || !j.events.length) st.done = true;
}
writeFileSync(out, JSON.stringify(st));
console.log(out, st.ev.length, st.done);
