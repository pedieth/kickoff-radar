// v17 (2026-12-31, Pedi): wider pool, diversification and a documented fill order. Every tier is filled every day
// (A strict fresh matches + league cap, B a backtested tennis / NBA filler, C/D a shared match only with a different
// low-correlation market, E relaxed quality, F per-leg band lifted, G any other market of a shared match), the Double
// never below the fair price, at most 2 legs per competition per day while other competitions can fill, and the
// identical pick never twice. Regression: 2026-12-30 (6 of 8 legs Scottish, two matches in two tiers each).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../docs/js/combo-lib.js';

const ok = () => true; // support check isolated: these tests are about the fill order
const am = (id, lg, legs, ko = 1e12) => ({
  match: { id, league: { id: lg, name: String(lg), order: 1 }, kickoff: ko, home: { name: `H${id}`, short: `H${id}` }, away: { name: `A${id}`, short: `A${id}` } },
  st: null, inj: {}, legs: legs.map(([key, odds, prob]) => ({ key, odds, prob, market: prob, model: null, injury: 0, move: 0, weather: 0, learn: 0, src: 'Polymarket', ev: prob * odds - 1, reason: 'r' })),
});
// a leg for every tier band, priced at or above fair
const full = (id, lg, b = 0) => am(id, lg, [
  ['OU:1.5:O', 1.42, 0.71 + b], ['BTTS:Y', 1.75, 0.58 + b], ['1X2:H', 2.2, 0.46 + b], ['H1OU:1.5:O', 2.9, 0.35 + b],
  ['OU:3.5:U', 1.45, 0.69 + b], ['DC:X2', 1.7, 0.59 + b], ['OU:2.5:U', 2.1, 0.48 + b], ['1X2:A', 3.0, 0.34 + b],
]);
const sel = (an, o = {}) => L.selectCombo(an, { seed: '2027-01-02', support: ok, markets: new Set([...L.ALLOWED_MARKETS, 'OU:3.5:U']), ...o });
const ids = (out) => out.flatMap((t) => t.legs.map((l) => l.matchId));

test('v17 A: on a full slate each match is in at most one tier and no competition has more than 2 legs', () => {
  const an = Array.from({ length: 16 }, (_, i) => full(`m${i}`, ['SC0', 'E0', 'SP1', 'I1', 'D1', 'F1'][i % 6], (i % 4) / 200));
  const out = sel(an);
  assert.deepEqual(out.map((t) => t.legs.length), [2, 2, 2, 2]);
  assert.equal(new Set(ids(out)).size, 8, 'no match in two tiers');
  const lg = {}; for (const l of out.flatMap((t) => t.legs)) lg[l.league] = (lg[l.league] || 0) + 1;
  assert.ok(Object.values(lg).every((n) => n <= 2), JSON.stringify(lg));
  assert.ok(out.every((t) => t.fill === 'A'));
});

test('v17 regression 2026-12-30: a Scottish-heavy slate no longer puts 6 of 8 legs in one league', () => {
  // the Scottish matches are slightly "safer", as on 30 Dec; four other leagues have fair legs too
  const an = [...Array.from({ length: 6 }, (_, i) => full(`s${i}`, 'SC0', 0.03)), ...Array.from({ length: 8 }, (_, i) => full(`o${i}`, ['E0', 'SP1', 'I1', 'D1'][i % 4]))];
  const out = sel(an);
  const sco = out.flatMap((t) => t.legs).filter((l) => l.league === 'SC0').length;
  assert.equal(sco, 2, `Scottish legs: ${sco}`);
  assert.equal(new Set(ids(out)).size, 8);
});

test('v17 C: a thin slate reuses a match only with a different, low-correlation market, and marks it', () => {
  const an = [full('a', 'E0'), full('b', 'SP1'), full('c', 'I1')];
  const out = sel(an);
  assert.deepEqual(out.map((t) => t.legs.length), [2, 2, 2, 2]);
  const byMatch = new Map();
  for (const t of out) for (const l of t.legs) { if (!byMatch.has(l.matchId)) byMatch.set(l.matchId, []); byMatch.get(l.matchId).push({ key: l.key, t: t.id, reason: l.reason }); }
  for (const [m, list] of byMatch) {
    assert.equal(new Set(list.map((x) => x.key)).size, list.length, `${m}: identical pick twice`);
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const lowOrG = L.lowCorr(list[i].key, list[j].key) || out.find((t) => t.id === list[j].t)?.fill === 'G';
      assert.ok(lowOrG, `${m}: ${list[i].key} + ${list[j].key} share a match without low correlation`);
    }
  }
  for (const t of out) for (const l of t.legs) if (byMatch.get(l.matchId).length > 1 && byMatch.get(l.matchId)[0].t !== t.id) assert.match(l.reason, /shared match/);
});

test('v17 LOW_CORR: result + goal-line pairs only; never over 2.5 + BTTS, over 2.5 + 1st half over, home win + 1X', () => {
  assert.ok(L.lowCorr('1X2:H', 'OU:3.5:U') && L.lowCorr('OU:3.5:U', '1X2:H'));
  assert.ok(L.lowCorr('DC:X2', 'OU:1.5:O'));
  for (const [a, b] of [['OU:2.5:O', 'BTTS:Y'], ['OU:2.5:O', 'H1OU:1.5:O'], ['1X2:H', 'DC:1X'], ['OU:2.5:U', 'OU:3.5:U'], ['BTTS:N', 'OU:2.5:U'], ['1X2:D', 'BTTS:N']]) assert.ok(!L.lowCorr(a, b), `${a} + ${b}`);
  for (const p of L.LOW_CORR) { const [a, b] = p.split('|'); assert.notEqual(L.fam(a), L.fam(b)); assert.ok(a < b, 'pairs stored sorted'); }
});

test('v17: the Double never takes a leg priced under fair, at any rung; other tiers may relax (marked)', () => {
  // every Double-band leg 2% under fair
  const an = Array.from({ length: 8 }, (_, i) => am(`u${i}`, ['E0', 'SP1', 'I1', 'D1'][i % 4], [['OU:1.5:O', 1.42, 0.69], ['BTTS:Y', 1.75, 0.56], ['H1OU:1.5:O', 2.9, 0.33]]));
  const out = sel(an);
  assert.equal(out[0].legs.length, 0, 'no fair-priced Double pair: no Double rather than one under fair');
  assert.equal(out[0].short, 2);
  assert.ok(out[1].legs.length === 2 && out[1].relaxed, 'Medium fills on a relaxed rung and says so');
  // one fair pair exists: the Double takes it on the strict rung
  an[0].legs[0] = { ...an[0].legs[0], prob: 0.72, market: 0.72, ev: 0.72 * 1.42 - 1 };
  an[1].legs[0] = { ...an[1].legs[0], prob: 0.72, market: 0.72, ev: 0.72 * 1.42 - 1 };
  const d = sel(an)[0];
  assert.deepEqual(d.legs.map((l) => l.matchId).sort(), ['u0', 'u1']);
  assert.equal(d.fill, 'A');
  assert.ok(d.legs.every((l) => l.ev >= 0));
  for (let k = 0; k < 60; k++) {
    const r = (s) => ((L.hash32(`${k}|${s}`) >>> 0) % 1000) / 1000;
    const slate = Array.from({ length: 2 + (k % 9) }, (_, i) => full(`r${k}${i}`, ['E0', 'SP1', 'SC0'][i % 3], r(i) * 0.04 - 0.03));
    for (const l of sel(slate)[0].legs) assert.ok(l.ev >= -1e-9, `slate ${k}: Double leg EV ${l.ev}`);
  }
});

test('v17 fill order: strict A before a shared match (C) before relaxed quality (E); never 3 legs, never one match twice in a tier', () => {
  for (let k = 0; k < 80; k++) {
    const r = (s) => ((L.hash32(`fo${k}|${s}`) >>> 0) % 1000) / 1000;
    const slate = Array.from({ length: 2 + (k % 12) }, (_, i) => full(`f${k}x${i}`, ['E0', 'SP1', 'SC0', 'I1'][i % 4], r(i) * 0.05 - 0.03));
    const out = sel(slate);
    const picks = out.flatMap((t) => t.legs.map((l) => `${l.matchId}|${l.key}`));
    assert.equal(new Set(picks).size, picks.length, `slate ${k}: identical pick twice`);
    for (const t of out) {
      assert.ok(t.legs.length === 0 || t.legs.length === 2, `slate ${k} ${t.name}: ${t.legs.length}`);
      if (t.legs.length) {
        assert.notEqual(t.legs[0].matchId, t.legs[1].matchId);
        assert.ok(t.total >= t.lo - 1e-9 && t.total <= t.hi + 1e-9, `slate ${k} ${t.name}: total ${t.total} outside the range`);
        assert.ok(/^(A|B|C|D|E|EC|ED|F|G)$/.test(t.fill), t.fill);
        if (t.fill !== 'A' && t.fill !== 'B' && t.fill !== 'C' && t.fill !== 'D') assert.ok(t.relaxed, `slate ${k} ${t.name}: rung ${t.fill} must say so`);
      } else assert.ok(t.id === 'banker' || slate.length <= 3, `slate ${k} ${t.name}: only the Double (no fair pair in range) or a 2-3 match slate with legs priced far under fair may leave a tier empty`);
    }
  }
});

test('v17 legacy option reproduces the v16 selection for backtests', () => {
  const an = Array.from({ length: 10 }, (_, i) => full(`l${i}`, ['E0', 'SP1'][i % 2], (i % 3) / 200));
  const v16 = L.selectCombo(an, { seed: 'x', support: ok, legacy: true });
  assert.deepEqual(v16.map((t) => t.legs.length), [2, 2, 2, 2]);
  assert.ok(v16.every((t) => t.fill === undefined));
});
