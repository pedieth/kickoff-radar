// 2026-12-31 regression (Pedi): the newest day card kept the "Today" badge and showed each tier's total odds after
// every tier was settled, while older cards showed ✓ / ✗. A settled tier shows its mark on every card; "Today" only
// sits on the current combo day (comboDay) and only while something on it is still open.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { comboDay } from '../docs/js/combo-lib.js';
import { json } from './helpers/fake-dom.js';

const realNow = Date.now;
const realFetch = globalThis.fetch;
afterEach(() => { Date.now = realNow; globalThis.fetch = realFetch; });

const leg = (result, extra = {}) => ({ matchId: '1', home: 'A', away: 'B', league: 'Premier League', kickoff: Date.parse('2026-12-30T15:00:00Z'), key: '1X2:H', pick: 'A to win', odds: 1.5, result, ...extra });
const tier = (id, name, total, results) => ({ id, name, total, range: 'total', lo: 1.9, hi: 2.2, legs: results.map((r) => leg(r)), result: results.includes('lost') ? 'lost' : results.includes('pending') ? 'pending' : results.every((r) => r === 'void') ? 'void' : 'won' });

test('chipText: settled tiers show their mark on every card, open tiers of the current day show odds', async () => {
  const { chipText } = await import('../docs/js/combo.js?settled=1');
  assert.equal(chipText(tier('banker', 'Double', 2.14, ['won', 'lost']), true), '✗');
  assert.equal(chipText(tier('banker', 'Double', 2.14, ['won', 'won']), true), '✓');
  assert.equal(chipText(tier('banker', 'Double', 2.14, ['void', 'void']), true), '↺');
  assert.equal(chipText(tier('banker', 'Double', 2.14, ['won', 'pending']), true), '2.14');
  assert.equal(chipText({ id: 'value', name: 'Medium', legs: [], total: null }, true), '–');
  assert.equal(chipText({ id: 'banker', result: 'lost', legs: 2 }, false), '✗', 'index summary rows');
});

test('isTodayCard: only the current combo day, and not once every tier is settled', async () => {
  const { isTodayCard } = await import('../docs/js/combo.js?settled=2');
  const now = Date.parse('2026-12-31T06:00:00Z'); // 09:30 Tehran: still the 2026-12-30 combo day (09:30 UTC start)
  assert.equal(comboDay(now).id, '2026-12-30');
  const settled = [tier('banker', 'Double', 2.14, ['won', 'lost']), tier('value', 'Medium', 3.06, ['lost', 'void']), tier('bold', 'Hard', 5.73, ['lost', 'lost']), tier('wild', 'Extreme', 8.3, ['lost', 'lost'])];
  assert.equal(isTodayCard('2026-12-30', settled, now), false, 'all settled: no Today badge');
  const open = [tier('banker', 'Double', 2.14, ['won', 'pending']), ...settled.slice(1)];
  assert.equal(isTodayCard('2026-12-30', open, now), true);
  assert.equal(isTodayCard('2026-12-29', open, now), false, 'an older date is never Today');
  assert.equal(isTodayCard('2026-12-30', open, Date.parse('2026-12-31T09:31:00Z')), false, 'next combo day started');
});

test('Combo tab, Day 2 fully settled before Day 3 is out: no Today badge, ✗ / ✓ chips like Day 1', async () => {
  const now = Date.parse('2026-12-31T06:00:00Z');
  Date.now = () => now;
  const { el, installGlobals, settle } = await import('./helpers/fake-dom.js');
  installGlobals();
  const day2 = { date: '2026-12-30', tiers: [tier('banker', 'Double', 2.14, ['won', 'lost']), tier('value', 'Medium', 3.06, ['lost', 'void']), tier('bold', 'Hard', 5.73, ['lost', 'lost']), tier('wild', 'Extreme', 8.3, ['lost', 'lost'])] };
  const idx = { v: 1, record: {}, days: [{ date: '2026-12-30', tiers: day2.tiers.map((t) => ({ id: t.id, name: t.name, total: t.total, legs: 2, result: t.result })) }, { date: '2026-12-29', tiers: [{ id: 'banker', name: 'Double', total: 2, legs: 2, result: 'lost' }, { id: 'wild', name: 'Extreme', total: 7.4, legs: 2, result: 'won' }] }] };
  globalThis.fetch = async (u) => {
    const name = String(u).split('/').pop().split('?')[0];
    const files = { 'index.json': idx, '2026-12-30.json': day2 };
    return files[name] ? json(files[name]) : new Response('404', { status: 404 });
  };
  const mod = await import('../docs/js/combo.js?settled=3');
  const root = el();
  mod.initCombo({ root });
  mod.showCombo();
  await settle();
  const h = root.querySelector('#combo-list').innerHTML;
  assert.match(h, /Day 2<\/b>/);
  assert.doesNotMatch(h, /cb-now/, 'no Today badge on a settled day');
  assert.doesNotMatch(h, /<b>2\.14<\/b>|<b>3\.06<\/b>|<b>5\.73<\/b>|<b>8\.30<\/b>/, 'no odds on settled chips');
  assert.match(h, /Double<\/span> <b>✗<\/b>/);
  assert.match(h, /Extreme<\/span> <b>✗<\/b>/);
  assert.match(h, /Extreme<\/span> <b>✓<\/b>/, 'Day 1 Extreme still won');
});
