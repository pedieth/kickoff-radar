// The real app.js on a fake DOM. Regression test for B5: one failed boot must not stop the feed for good.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { el, installGlobals, settle, json } from './helpers/fake-dom.js';

test('B5: the trades feed recovers after a failed startup', async () => {
  const doc = installGlobals();
  doc.querySelector('#whale-min').value = '1000';
  const now = Math.floor(Date.now() / 1000);
  let sportsCalls = 0;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/sports')) return ++sportsCalls === 1 ? json({}, 503) : json([{ sport: 'epl', tags: '1,100350' }]);
    if (u.includes('/events/keyset')) return json({ events: [], next_cursor: null });
    if (u.includes('/v2/trades')) return json({ data: [{ event_slug: 'epl-ars-che-2026-12-03', slug: 'epl-ars-che-2026-12-03-ars', size: 4000, price: 0.5, side: 'BUY', outcome: 'Yes', title: 'Arsenal vs. Chelsea', timestamp: now, transaction_hash: '0xa', token_id: '1', proxy_wallet: '0x0000000000000000000000000000000000000001' }] });
    if (u.includes('/v2/positions')) return json({ data: [], pagination: {} });
    return json({}, 404);
  };
  await import('../docs/js/app.js');
  await settle();
  const status = doc.querySelector('#whale-status');
  assert.match(status.textContent, /Feed error/);
  await doc.querySelector('#whale-min').fire('change'); // the next poll
  await settle();
  assert.equal(sportsCalls, 2, 'boot ran again');
  assert.match(status.textContent, /^1 trades/);
});
