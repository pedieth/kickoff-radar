// v22 (2027-01-01, Pedi): picks kick off only 13:00-06:00 Tehran (09:30-02:30 UTC), enforced in selectCombo whatever
// pool it gets; optional market-family cap across the day's legs (off in production until a backtest passes).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../docs/js/combo-lib.js';

const ok = () => true;
const am = (id, lg, ko, legs) => ({
  match: { id, league: { id: lg, name: lg, order: 1 }, kickoff: ko, home: { name: `H${id}`, short: `H${id}` }, away: { name: `A${id}`, short: `A${id}` } },
  st: null, inj: {}, legs: legs.map(([key, odds, prob]) => ({ key, odds, prob, market: prob, model: null, injury: 0, move: 0, weather: 0, learn: 0, src: 'Polymarket', ev: prob * odds - 1, reason: 'r' })),
});
const full = (id, lg, ko, b = 0) => am(id, lg, ko, [
  ['OU:1.5:O', 1.42, 0.71 + b], ['BTTS:Y', 1.75, 0.58 + b], ['1X2:H', 2.2, 0.46 + b], ['H1OU:1.5:O', 2.9, 0.35 + b],
  ['BTTS:N', 1.45, 0.69 + b], ['DC:X2', 1.7, 0.59 + b], ['OU:2.5:U', 2.1, 0.48 + b], ['1X2:A', 3.0, 0.34 + b],
]);
const DAY = '2026-12-31';
const at = (iso) => Date.parse(iso);

test('v22 window: 2026-12-31 combo day = 09:30 UTC 31 Dec to 02:30 UTC 1 Jan (13:00 to 06:00 Tehran)', () => {
  const w = L.pickWindow(DAY);
  assert.equal(w.start, at('2026-12-31T09:30:00Z'));
  assert.equal(w.end, at('2027-01-01T02:30:00Z'));
  assert.equal(L.pickWindow('k3'), null);
  assert.ok(L.inPickWindow(at('2026-12-31T13:10:00Z'), DAY));
  assert.ok(!L.inPickWindow(at('2027-01-01T04:00:00Z'), DAY), 'A-League 04:00 UTC next morning is out');
  assert.ok(!L.inPickWindow(at('2026-12-31T06:00:00Z'), DAY), 'before the 09:30 UTC publish is out');
});

test('v22 regression 2026-12-31: A-League legs kicking off after 06:00 Tehran never reach a tier, even on a thin slate', () => {
  const an = [
    full('aus1', 'AUS', at('2027-01-01T04:00:00Z'), 0.05), full('aus2', 'AUS', at('2027-01-01T08:00:00Z'), 0.05),
    full('early', 'KSA', at('2026-12-31T07:00:00Z'), 0.05),
    ...Array.from({ length: 6 }, (_, i) => full(`k${i}`, ['KSA', 'POR', 'ENG'][i % 3], at('2026-12-31T13:10:00Z') + i * 36e5)),
  ];
  const out = L.selectCombo(an, { seed: DAY, support: ok, window: DAY });
  const legs = out.flatMap((t) => t.legs);
  assert.ok(legs.length > 0);
  for (const l of legs) assert.ok(!['aus1', 'aus2', 'early'].includes(l.matchId), `${l.matchId} outside the window`);
  // without the window the same slate would take them (they are priced best): the filter is what keeps them out
  const loose = L.selectCombo(an, { seed: DAY, support: ok }).flatMap((t) => t.legs).map((l) => l.matchId);
  assert.ok(loose.some((id) => ['aus1', 'aus2', 'early'].includes(id)));
});

test('v22 gatherCombo passes the combo day as the window (production never picks outside 13:00-06:00 Tehran)', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../docs/js/combo-data.js', import.meta.url), 'utf8');
  assert.match(src, /selectCombo\(all, \{[^}]*window: until \? null : day/);
});

test('v22 market cap: when on, no market family has more than n legs across the day; off by default', () => {
  assert.equal(L.MARKET_CAP, 0);
  const an = Array.from({ length: 16 }, (_, i) => full(`m${i}`, ['SC0', 'E0', 'SP1', 'I1', 'D1', 'F1'][i % 6], 1e12, (i % 4) / 200));
  const out = L.selectCombo(an, { seed: '2027-01-02', support: ok, marketCap: 2 });
  assert.deepEqual(out.map((t) => t.legs.length), [2, 2, 2, 2]);
  const c = {}; for (const l of out.flatMap((t) => t.legs)) { const f = l.key.split(':')[0]; c[f] = (c[f] || 0) + 1; }
  assert.ok(Object.values(c).every((n) => n <= 2), JSON.stringify(c));
  const bt = L.selectCombo(an, { seed: '2027-01-02', support: ok, marketCap: 1, capFams: ['BTTS'] }).flatMap((t) => t.legs).filter((l) => l.key.startsWith('BTTS'));
  assert.ok(bt.length <= 1);
});
