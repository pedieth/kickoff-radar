// Market whitelist (combo-lib v10, Pedi 2026-12-29): every selected leg's market must be on the list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../docs/js/combo-lib.js';
import { marketsFromXg } from '../docs/js/model.js';

const T0 = Date.parse('2027-01-20T12:00:00Z');
const ALL_KEYS = [
  '1X2:H', '1X2:D', '1X2:A', 'DC:1X', 'DC:X2', 'DC:12', 'DNB:H', 'DNB:A', 'BTTS:Y', 'BTTS:N',
  ...['0.5', '1.5', '2.5', '3.5', '4.5'].flatMap((x) => [`OU:${x}:O`, `OU:${x}:U`]),
  ...['0.5', '1.5', '2.5'].flatMap((x) => [`H1OU:${x}:O`, `H1OU:${x}:U`, `H2OU:${x}:O`, `H2OU:${x}:U`]),
  'AH:1.5:H', 'AH:1.5:A', 'AH:2.5:H', 'AH:2.5:A', 'AH:0.5:H', 'AH:3.5:A', 'BML:H', 'TML:A',
];
const h2Yes = { home: { n: 8, goals: 20, second: 14 }, away: { n: 8, goals: 18, second: 12 }, h2h: null };
function day(seed, h2 = null) {
  const out = [];
  for (let i = 0; i < 24; i++) {
    const lam = 0.8 + ((L.hash32(`${seed}|${i}|l`) % 150) / 100), mu = 0.6 + ((L.hash32(`${seed}|${i}|m`) % 140) / 100);
    const mk = marketsFromXg(lam, mu);
    const legs = ALL_KEYS.map((key) => {
      const p = L.legProb(key, mk) ?? 0.5;
      const odds = Math.round(Math.max(1.02, 0.97 / Math.max(0.02, Math.min(0.98, p))) * 100) / 100;
      return { key, odds, prob: p, ev: p * odds - 1, market: p, model: null, injury: 0, move: 0, weather: 0, learn: 0, reason: 'r' };
    });
    out.push({ match: { id: `m${i}`, league: { id: i % 2 ? 700 : 'X', name: 'L', order: i }, home: { name: `H${i}`, short: `H${i}` }, away: { name: `A${i}`, short: `A${i}` }, kickoff: T0 + i * 600e3 }, legs, h2 });
  }
  return out;
}

test('every selected leg is on the market whitelist, over many synthetic days', () => {
  let n = 0;
  for (let d = 0; d < 40; d++) {
    for (const t of L.selectCombo(day(`d${d}`, d % 2 ? h2Yes : null), { seed: `d${d}`, tiers: L.LEGACY_TIERS })) {
      for (const l of t.legs) { n++; assert.ok(L.ALLOWED_MARKETS.has(l.key), `${l.key} not allowed`); }
    }
  }
  assert.ok(n > 100);
});

test('whitelist content is exactly Pedi\'s list', () => {
  for (const k of ['OU:3.5:U', 'OU:0.5:O', 'H1OU:2.5:U', 'H1OU:0.5:U', 'H2OU:0.5:O', 'DNB:H', 'AH:0.5:H', 'AH:3.5:H', 'OU:4.5:O']) assert.ok(!L.marketAllowed(k), k);
  for (const k of ['1X2:H', '1X2:D', '1X2:A', 'DC:1X', 'DC:X2', 'DC:12', 'OU:1.5:O', 'OU:2.5:O', 'OU:3.5:O', 'OU:1.5:U', 'OU:2.5:U', 'H1OU:0.5:O', 'H1OU:1.5:O', 'BTTS:Y', 'BTTS:N', 'AH:1.5:H', 'AH:2.5:A', 'H2OU:1.5:O']) assert.ok(L.marketAllowed(k), k);
  assert.equal(L.ALLOWED_MARKETS.size, 20);
});

test('2nd half over 1.5 only in a match with a 2nd-half goal pattern (both teams form, or head-to-head)', () => {
  assert.ok(!L.h2Ok(null));
  assert.ok(L.h2Ok(h2Yes));
  assert.ok(!L.h2Ok({ ...h2Yes, away: { n: 8, goals: 18, second: 9 } }), 'one side 50% is not enough');
  assert.ok(!L.h2Ok({ ...h2Yes, home: { n: 4, goals: 10, second: 9 } }), 'too few games');
  const lean = { n: 5, goals: 10, second: 5 }, firstHalf = { n: 5, goals: 10, second: 3 };
  assert.ok(L.h2Ok({ home: lean, away: lean, h2h: { n: 4, goals: 10, second: 7 } }), 'recent meetings + form not against');
  assert.ok(!L.h2Ok({ home: null, away: null, h2h: { n: 4, goals: 10, second: 7 } }), 'H2H alone is never enough');
  assert.ok(!L.h2Ok({ home: lean, away: firstHalf, h2h: { n: 4, goals: 10, second: 8 } }), 'current form beats H2H');
  assert.ok(!L.h2Ok({ home: lean, away: lean, h2h: { n: 2, goals: 6, second: 6 } }));
  // only meetings since 1 July of last season count
  assert.equal(new Date(L.h2hSince(Date.UTC(2026, 11, 29))).toISOString().slice(0, 10), '2025-07-01');
  assert.equal(new Date(L.h2hSince(Date.UTC(2027, 7, 10))).toISOString().slice(0, 10), '2026-07-01');
  const sum = { lastFiveGames: [{ team: { id: '1' }, events: [{ id: 'a' }, { id: 'b' }] }, { team: { id: '2' }, events: [{ id: 'c' }] }],
    seasonseries: [{ type: 'head-to-head', events: [{ id: 'old', date: '2025-01-04T15:00Z' }, { id: 'new', date: '2025-09-20T15:00Z' }] }] };
  assert.deepEqual(L.h2EventIds(sum, { home: { id: '1' }, away: { id: '2' }, kickoff: Date.UTC(2026, 11, 29) }), { home: ['a', 'b'], away: ['c'], h2h: ['new'] });
  assert.deepEqual(L.halfSplit([{ ft: { h: 2, a: 1 }, ht: { h: 0, a: 1 } }, { ft: { h: 1, a: 0 }, ht: null }]), { n: 1, goals: 3, second: 2 });
  const tiers = L.selectCombo(day('noh2'), { seed: 'noh2' });
  assert.ok(tiers.every((t) => t.legs.every((l) => !l.key.startsWith('H2OU'))));
});

test('handicap plus side and 2nd half legs: labels, probabilities and grading', () => {
  const mk = marketsFromXg(1.6, 1.0);
  assert.ok(mk.ahHome['1.5'] > mk.dc1x && mk.ahHome['2.5'] > mk.ahHome['1.5'] && mk.ahAway['1.5'] > mk.dcx2);
  assert.ok(mk.over2h['1.5'] > mk.over1h['1.5']);
  assert.equal(L.legLabel('AH:1.5:A', 'LEE', 'HUL'), 'HUL +1.5 (handicap)');
  assert.equal(L.legLabel('H2OU:1.5:O', 'a', 'b'), '2nd half over 1.5 goals');
  assert.equal(L.gradeLeg('AH:1.5:H', { h: 0, a: 1 }), 'won');
  assert.equal(L.gradeLeg('AH:1.5:H', { h: 0, a: 2 }), 'lost');
  assert.equal(L.gradeLeg('AH:2.5:A', { h: 3, a: 1 }), 'won');
  assert.equal(L.gradeLeg('AH:2.5:A', { h: 3, a: 0 }), 'lost');
  assert.equal(L.gradeLeg('H2OU:1.5:O', { h: 2, a: 1 }, { h: 1, a: 0 }), 'won');
  assert.equal(L.gradeLeg('H2OU:1.5:O', { h: 2, a: 1 }, { h: 1, a: 1 }), 'lost');
  assert.equal(L.gradeLeg('H2OU:1.5:O', { h: 2, a: 1 }, null), null);
  assert.equal(L.marketName('AH:1.5:H'), 'Handicap');
});

test('Polymarket spreads give only the plus side (the other team of a -1.5 / -2.5 market)', () => {
  const ms = [
    { type: 'spreads', title: 'Leeds United FC (-1.5)', line: -1.5, outcomes: ['Leeds United FC', 'Hull City AFC'], price: 0.265 },
    { type: 'spreads', title: 'Hull City AFC (-2.5)', line: -2.5, outcomes: ['Hull City AFC', 'Leeds United FC'], price: 0.0165 },
    { type: 'spreads', title: 'Leeds United FC (-3.5)', line: -3.5, outcomes: ['Leeds United FC', 'Hull City AFC'], price: 0.034 },
    { type: 'second_half_totals', title: '2nd Half O/U 1.5', line: 1.5, outcomes: ['Over', 'Under'], price: 0.45 },
  ];
  const o = L.pmOffers(ms, 'Hull City', 'Leeds United');
  const keys = o.offers.map((x) => x.key).sort();
  assert.deepEqual(keys, ['AH:1.5:H', 'AH:2.5:A', 'H2OU:1.5:O', 'H2OU:1.5:U']);
  const h = o.offers.find((x) => x.key === 'AH:1.5:H');
  assert.ok(Math.abs(h.odds - 1 / 0.735) < 0.01);
});
