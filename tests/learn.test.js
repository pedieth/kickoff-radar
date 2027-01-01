// Weekly learning loop: shrinkage, caps, adopt-only-if-better, fail-safe loading of docs/data/learned.json.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as L from '../docs/js/combo-lib.js';
import { fitAdj, decide, ownObs, evaluate, calibration, signalReport, neutral, PRIOR_N } from '../scripts/learn/learn-lib.mjs';
import { readLearned } from '../scripts/combo-daily.mjs';
import { learnLine } from '../docs/js/combo.js';

const near = (a, b, eps = 1e-4) => assert.ok(Math.abs(a - b) <= eps, `${a} ≈ ${b}`);
/** n legs of one cell, `hits` of them won, each priced at p. */
const obs = (n, hits, { key = 'OU:2.5:O', odds = 1.5, p = 0.6 } = {}) => Array.from({ length: n }, (_, i) => ({ key, odds, p, won: i < hits ? 1 : 0 }));

test('learning: a few results barely move a cell, many move it toward the real miss (shrinkage)', () => {
  // 60 legs at 60% that hit 70%: raw miss +10 pts, shrunk to 60*0.1/(60+500)
  const few = fitAdj(obs(60, 42));
  near(few.adj['OU:2.5:O|value'], (42 - 36) / (60 + PRIOR_N));
  assert.ok(few.adj['OU:2.5:O|value'] < 0.011);
  const many = fitAdj(obs(5000, 3100));   // +2 pts raw
  near(many.adj['OU:2.5:O|value'], (3100 - 3000) / 5500);
  assert.ok(many.adj['OU:2.5:O|value'] > few.adj['OU:2.5:O|value'] * 0.9);
  // under MIN_CELL results: no adjustment at all, but the count is kept
  const tiny = fitAdj(obs(10, 10));
  assert.equal(tiny.adj['OU:2.5:O|value'], undefined);
  assert.equal(tiny.n['OU:2.5:O|value'], 10);
  // legs outside every tier band are ignored
  assert.deepEqual(fitAdj(obs(500, 500, { odds: 1.35 })).adj, {});
});

test('learning: every adjustment is capped at 3 points, in the fit, the loader and the lookup', () => {
  const big = fitAdj(obs(20000, 20000, { odds: 1.2, key: '1X2:H' }));
  assert.equal(big.adj['1X2:H|banker'], L.LEARN_CAP);
  assert.equal(fitAdj(obs(20000, 0, { odds: 2.1, key: 'BTTS:Y' })).adj['BTTS:Y|wild'], -L.LEARN_CAP);
  const l = L.loadLearned({ v: 1, version: 3, date: '2026-12-28', adj: { '1X2:H|banker': 0.5, 'OU:2.5:U|wild': -0.2 } });
  assert.equal(l.adj.get('1X2:H|banker'), 0.03);
  assert.equal(L.learnedAdj(l, '1X2:H', 1.2), 0.03);
  assert.equal(L.learnedAdj(l, 'OU:2.5:U', 2.2), -0.03);
  assert.equal(L.learnedAdj(l, '1X2:H', 1.5), 0, 'other odds band');
  assert.equal(L.learnedAdj(l, '1X2:H', 1.35), 0, 'between bands');
  assert.equal(L.learnCell('OU:2.5:O', 1.5), 'OU:2.5:O|value');
});

test('learning: a new adjustment is adopted only if it beats the current one on the held-out window', () => {
  const ev = (ll, rates) => ({ logLoss: ll, tiers: Object.fromEntries(['banker', 'value', 'bold', 'wild'].map((id, i) => [id, { name: id, legRate: rates[i][0], comboRate: rates[i][1] }])) });
  const cur = ev(0.631, [[0.84, 0.65], [0.68, 0.33], [0.57, 0.23], [0.41, 0.14]]);
  assert.equal(decide(cur, ev(0.630, [[0.85, 0.66], [0.68, 0.33], [0.58, 0.24], [0.41, 0.15]])).adopt, true);
  const worseTier = decide(cur, ev(0.630, [[0.84, 0.59], [0.70, 0.40], [0.60, 0.30], [0.50, 0.20]]));
  assert.equal(worseTier.adopt, false, 'better log loss but Easy combos fell');
  assert.match(worseTier.why, /banker combo hit fell/);
  assert.equal(decide(cur, ev(0.630, [[0.83, 0.65], [0.68, 0.33], [0.57, 0.23], [0.41, 0.14]])).adopt, false, 'a leg rate fell');
  assert.equal(decide(cur, ev(0.632, [[0.9, 0.7], [0.7, 0.4], [0.6, 0.3], [0.5, 0.2]])).adopt, false, 'log loss worse');
  assert.equal(decide(cur, cur).adopt, false, 'equal is not better');
  assert.equal(decide({ ...cur, logLoss: null }, cur).adopt, false);
});

test('learning: a missing, broken or odd learned.json means no adjustment (fail-safe)', async () => {
  for (const bad of [null, undefined, 3, 'x', [], {}, { v: 2, adj: {} }, { v: 1 }, { v: 1, adj: [] }, { v: 1, adj: { '1X2:H|banker': 'big' } },
    { v: 1, adj: { '1X2:H|banker': NaN } }, { v: 1, adj: { '1X2:H|banker': Infinity } }, { v: 1, adj: { 'drop table': 0.01 } }]) {
    assert.equal(L.loadLearned(bad), null, JSON.stringify(bad));
  }
  assert.equal(L.learnedAdj(null, '1X2:H', 1.2), 0);
  assert.equal(L.learnedAdj(L.loadLearned(neutral('2026-12-27')), '1X2:H', 1.2), 0);
  const dir = await mkdtemp(join(tmpdir(), 'learn-'));
  assert.equal(await readLearned(join(dir, 'missing.json')), null);
  await writeFile(join(dir, 'bad.json'), '{"v":1,"adj":{');
  assert.equal(await readLearned(join(dir, 'bad.json')), null);
  await writeFile(join(dir, 'ok.json'), JSON.stringify({ v: 1, version: 2, date: '2026-12-28', adj: { 'DC:1X|banker': 0.01 } }));
  assert.equal((await readLearned(join(dir, 'ok.json'))).adj.get('DC:1X|banker'), 0.01);
  // the shipped file itself loads
  const shipped = JSON.parse(await readFile(new URL('../docs/data/learned.json', import.meta.url), 'utf8'));
  assert.ok(L.loadLearned(shipped), 'docs/data/learned.json is valid');
  for (const v of Object.values(shipped.adj)) assert.ok(Math.abs(v) <= L.LEARN_CAP);
});

test('learning: own graded legs are read without the learned nudge; reports and signals', () => {
  const day = { tiers: [{ legs: [
    { key: 'BTTS:Y', odds: 2.1, prob: 0.5, result: 'won', league: 'LaLiga', kickoff: 1, sig: { learn: 0.02, weather: -0.01 } },
    { key: 'DC:1X', odds: 1.2, prob: 0.82, result: 'lost', league: 'LaLiga', kickoff: 1 },
    { key: 'DC:1X', odds: 1.2, prob: 0.82, result: 'pending' }, { key: 'DC:1X', odds: 1.2, prob: 0.82, result: 'void' },
  ] }] };
  const o = ownObs([day]);
  assert.equal(o.length, 2);
  near(o[0].p, 0.48);
  const cal = calibration(o, (x) => x.key);
  assert.deepEqual(cal['DC:1X'], { n: 1, hit: 0, predicted: 0.82, gap: -0.82 });
  const s = signalReport(o);
  assert.equal(s.weather.n, 1);
  assert.equal(s.weather.helped, false, 'the weather nudge lowered a leg that won');
  assert.equal(s.injury.n, 0);
});

test('learning: evaluate runs the production selection over combo days (3-leg tiers since v24)', () => {
  const t0 = Date.UTC(2026, 11, 20, 15, 0);
  const m = (i, won) => ({ id: `m${i}`, lg: ['E0', 'SP1', 'I1', 'D1'][i % 4], t: t0 + i * 600e3, home: `H${i}`, away: `A${i}`, legs: [{ key: '1X2:H', odds: 1.28, p: 0.82 - i * 0.01, won }] });
  const r = evaluate([m(0, 1), m(1, 1), m(2, 1), m(3, 0)], null);
  assert.equal(r.days, 1);
  assert.equal(r.tiers.banker.legs, 3);
  assert.equal(r.tiers.banker.combos, 1);
  assert.equal(r.tiers.banker.combosWon, 1, 'the three most likely Double legs (m0, m1, m2) all won');
  assert.ok(r.logLoss > 0);
  const old = evaluate([m(0, 1), m(1, 1), m(2, 1), m(3, 0)], null, { tiers: L.TIERS, perTier: 2 });
  assert.ok(old.tiers.banker, '2-leg format still scorable');
});

test('Combo tab: the learning line is one short line, and absent for a bad file', () => {
  assert.equal(learnLine(null), '');
  assert.equal(learnLine({ v: 2 }), '');
  assert.equal(learnLine({ v: 1, version: 0, adj: {} }), '');
  const a = learnLine({ v: 1, version: 2, results: 30269, date: '2026-12-28', adj: {} });
  assert.match(a, /Model learned from 30,269 results · updated (28 Dec|Dec 28)/);
  assert.match(learnLine({ v: 1, version: 0, checkedResults: 30269, checkedAt: '2026-12-27' }), /checked against 30,269 results · (27 Dec|Dec 27)/);
  assert.ok(a.replace(/<[^>]+>/g, '').length < 60);
});
