// A small stand-in for gamma /events/keyset: honours limit, after_cursor, order=volume24hr and end_date_min/max.
import { json } from './fake-dom.js';

export function keyset(events, url) {
  const q = new URL(url).searchParams;
  let list = events.slice();
  const lo = q.get('end_date_min'), hi = q.get('end_date_max');
  if (lo) list = list.filter((e) => Date.parse(e.endDate) >= Date.parse(lo));
  if (hi) list = list.filter((e) => Date.parse(e.endDate) <= Date.parse(hi));
  if (q.get('order') === 'volume24hr') list.sort((a, b) => b.volume24hr - a.volume24hr);
  const limit = Number(q.get('limit')) || 100;
  const from = Number(q.get('after_cursor') || 0);
  const page = list.slice(from, from + limit);
  return json({ events: page, next_cursor: from + limit < list.length ? String(from + limit) : null });
}

const iso = (ms) => new Date(ms).toISOString();

/** The 1X2 event of a game: three Yes/No moneyline markets. */
export function mainEvent({ id, slug, home, away, kickoff, vol = 200, prices = [0.55, 0.25, 0.2], gameId = Number(id) }) {
  const mk = (cid, title, p) => ({ conditionId: cid, groupItemTitle: title, sportsMarketType: 'moneyline', outcomes: '["Yes","No"]', outcomePrices: JSON.stringify([String(p), String(1 - p)]), gameStartTime: iso(kickoff) });
  return {
    id: String(id), slug, title: `${home} vs. ${away}`, gameId, volume24hr: vol, endDate: iso(kickoff), startTime: iso(kickoff),
    tags: [{ slug: 'games' }, { slug: 'soccer' }],
    teams: [{ name: home, ordering: 'home' }, { name: away, ordering: 'away' }],
    markets: [mk(`0x${id}h`, home, prices[0]), mk(`0x${id}d`, `Draw (${home} vs. ${away})`, prices[1]), mk(`0x${id}a`, away, prices[2])],
  };
}

/** A sibling event with no moneyline: "More Markets" (spread named by team) or "Exact Score" (Yes/No). */
export function sideEvent({ id, slug, home, away, kickoff, vol = 50000, kind = 'more-markets', gameId }) {
  const markets = kind === 'exact-score'
    ? [{ conditionId: `0x${id}x`, sportsMarketType: 'soccer_exact_score', outcomes: '["Yes","No"]', outcomePrices: '["0.14","0.86"]', gameStartTime: iso(kickoff) }]
    : [{ conditionId: `0x${id}s`, sportsMarketType: 'spreads', outcomes: JSON.stringify([home, away]), outcomePrices: '["0.09","0.91"]', gameStartTime: iso(kickoff) }];
  return {
    id: String(id), slug: `${slug}-${kind}`, title: `${home} vs. ${away} - ${kind}`, gameId, volume24hr: vol, endDate: iso(kickoff), startTime: iso(kickoff),
    tags: [{ slug: 'games' }, { slug: 'soccer' }], markets,
  };
}

/** Busy futures that sort above a quiet 1X2 market on 24h volume. */
export function futures(n, { vol = 500, end = Date.now() + 200 * 86400e3 } = {}) {
  return Array.from({ length: n }, (_, i) => ({ id: `f${i}`, slug: `future-${i}`, title: `Future ${i}`, volume24hr: vol, endDate: iso(end), tags: [{ slug: 'soccer' }], markets: [] }));
}

/** A stand-in for gamma /markets?sports_market_types=moneyline: the moneyline markets of events in the end-date window, 100 a page. */
export function moneyline(events, url) {
  const q = new URL(url).searchParams;
  const lo = q.get('end_date_min'), hi = q.get('end_date_max');
  let list = events.filter((e) => (!lo || Date.parse(e.endDate) >= Date.parse(lo)) && (!hi || Date.parse(e.endDate) <= Date.parse(hi)));
  const rows = list.flatMap((e) => (e.markets || []).filter((m) => m.sportsMarketType === q.get('sports_market_types')).map((m) => ({ ...m, description: 'x'.repeat(50), events: [{ id: e.id, slug: e.slug }] })));
  const off = Number(q.get('offset') || 0), limit = Number(q.get('limit')) || 100;
  return json(rows.slice(off, off + limit));
}
