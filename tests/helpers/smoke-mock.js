// Preloaded by the smoke test: polymarket answers, but every wallet lookup is rate-limited.
const json = (b, status = 200, h = {}) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json', ...h } });
const now = Math.floor(Date.now() / 1000);
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes('/sports')) return json([{ sport: 'epl', tags: '1,100350' }]);
  if (u.includes('/events/keyset')) return json({ events: [], next_cursor: null });
  if (u.includes('/v2/positions')) return json({}, 429, { 'retry-after': '0.001' });
  if (u.includes('/v2/trades')) return json({ data: [{ event_slug: 'epl-ars-che-2026-12-03', slug: 'epl-ars-che-2026-12-03-ars', size: 4000, price: 0.5, side: 'BUY', outcome: 'Yes', title: 'Arsenal vs. Chelsea', timestamp: now, proxy_wallet: '0x0000000000000000000000000000000000000001' }] });
  return json({}, 404);
};
