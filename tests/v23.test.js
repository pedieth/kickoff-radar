// v23 (2027-01-01 23:03 Tehran, Pedi): postponed legs settle as void at once (two sources), 3-leg tiers from the
// 2027-01-02 combo, market mix (1 BTTS a day, no family above 3 of 12, a match-result / double-chance leg when one
// qualifies), 1X2 / DC priced at Polymarket.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as L from '../docs/js/combo-lib.js';
import { gradeDay, assertResultsOnly, recheckVoids, FINISH_MS, CANCEL_WAIT_MS } from '../scripts/combo-daily.mjs';
import { offMatches } from '../docs/js/combo-data.js';

const H = 3600e3;
const ok = () => true;
const fam = (k) => k.split(':')[0];
const am = (id, lg, ko, legs) => ({
  match: { id, league: { id: lg, name: lg, order: 1 }, kickoff: ko, home: { name: `H${id}`, short: `H${id}` }, away: { name: `A${id}`, short: `A${id}` } },
  st: null, inj: {}, legs: legs.map(([key, odds, prob]) => ({ key, odds, prob, market: prob, model: null, injury: 0, move: 0, weather: 0, learn: 0, src: 'Polymarket', ev: prob * odds - 1, reason: 'r' })),
});
// every leg a little above fair; BTTS clearly the "best" by price, 1X2 / DC only just fair
const slate = (n, ko = Date.UTC(2027, 0, 2, 15)) => Array.from({ length: n }, (_, i) => {
  const e = (i % 5) / 1000;
  const f = (o, extra = 0.004) => 1 / o + extra + e;
  return am(`m${i}`, `L${i % 8}`, ko + (i % 6) * H, [
    ['DC:1X', 1.25, f(1.25, 0.001)], ['OU:1.5:O', 1.3, f(1.3)], ['H1OU:0.5:O', 1.28, f(1.28)], ['1X2:H', 1.45, f(1.45, 0.001)],
    ['BTTS:Y', 1.45, f(1.45, 0.03)], ['OU:2.5:O', 1.7, f(1.7)], ['BTTS:N', 1.75, f(1.75, 0.03)], ['H1OU:1.5:O', 2.0, f(2.0)],
    ['1X2:A', 2.05, f(2.05, 0.001)], ['OU:2.5:U', 2.1, f(2.1)], ['DC:X2', 1.6, f(1.6, 0.001)], ['BTTS:Y', 2.0, f(2.0, 0.03)],
  ].filter((x, j, a) => a.findIndex((y) => y[0] === x[0]) === j));
});
const fmt = L.comboFormat('2027-01-02');
const run = (an, day = '2027-01-02') => { const f = L.comboFormat(day); return L.selectCombo(an, { seed: day, support: ok, tiers: f.tiers, perTier: f.perTier, famCaps: f.famCaps, mixNeed: f.mixNeed, famTiers: f.famTiers }); };

test('v23 format: 3 legs from 2027-01-02, same total ranges, published 2-leg days keep the v22 format', () => {
  assert.equal(fmt.perTier, 3);
  assert.deepEqual(fmt.tiers.map((t) => [t.lo, t.hi]), L.TIERS.map((t) => [t.lo, t.hi]));
  for (const t of fmt.tiers) {
    // a 3-leg total at the band's cube root sits inside the tier, and the band is never narrower than that
    assert.ok(t.legLo ** 3 <= t.lo + 1e-9 && t.legHi ** 3 >= t.hi - 1e-9, t.name);
    assert.ok(t.legLo < Math.cbrt(t.lo) && t.legHi > Math.cbrt(t.hi));
  }
  const old = L.comboFormat('2027-01-01');
  assert.equal(old.perTier, 2); assert.equal(old.tiers, L.TIERS); assert.equal(old.famCaps, null);
});

test('v23 selection: every tier exactly 3 legs from 3 different matches, totals in range, legs in the 3-leg band', () => {
  const out = run(slate(24));
  assert.deepEqual(out.map((t) => t.legs.length), [3, 3, 3, 3]);
  out.forEach((t, i) => {
    const def = fmt.tiers[i];
    assert.equal(new Set(t.legs.map((l) => l.matchId)).size, 3, `${t.name}: 3 matches`);
    assert.ok(t.total >= def.lo - 1e-9 && t.total <= def.hi + 1e-9, `${t.name} total ${t.total}`);
    for (const l of t.legs) assert.ok(L.inLegBand(l.odds, def), `${t.name} leg ${l.odds}`);
    assert.equal(t.n, 3); assert.equal(L.expectedLegs(t), 3);
  });
  assert.equal(L.expectedLegs({ id: 'banker', range: 'total' }), 2, 'published 2-leg days still read as 2 legs');
  assert.match(L.rangeText(out[0]), /3 legs$/);
});

test('v23 market mix: at most one BTTS leg (in Hard), no family above 3 of 12, at least 4 families, a 1X2 / DC leg', () => {
  const out = run(slate(24));
  const legs = out.flatMap((t) => t.legs);
  const c = {}; for (const l of legs) c[fam(l.key)] = (c[fam(l.key)] || 0) + 1;
  assert.ok((c.BTTS || 0) <= 1, JSON.stringify(c));
  assert.ok(Object.values(c).every((n) => n <= 3), JSON.stringify(c));
  assert.ok(Object.keys(c).length >= 4, JSON.stringify(c));
  assert.ok((c['1X2'] || 0) + (c.DC || 0) >= 1, JSON.stringify(c));
  for (const t of out) if (t.id !== 'bold') assert.ok(!t.legs.some((l) => l.key.startsWith('BTTS')), `${t.name} has no BTTS`);
  // without the mix the same slate is BTTS-heavy: the rule is what changes it
  const free = L.selectCombo(slate(24), { seed: '2027-01-02', support: ok, tiers: fmt.tiers, perTier: 3 }).flatMap((t) => t.legs).filter((l) => l.key.startsWith('BTTS'));
  assert.ok(free.length > 1);
});

test('v23 no empty tier: a slate of exactly 3 usable matches still fills all four 3-leg tiers, one BTTS at most', () => {
  const ko = Date.UTC(2027, 0, 2, 15);
  const f = (o) => 1 / o + 0.005;
  const an = [0, 1, 2].map((i) => am(`s${i}`, `L${i}`, ko + i * H, [['DC:1X', 1.28, f(1.28)], ['OU:2.5:O', 1.45, f(1.45)], ['H1OU:1.5:O', 1.7, f(1.7)], ['1X2:A', 2.0, f(2.0)], ['BTTS:Y', 1.7, f(1.7) + 0.02]]));
  const out = run(an);
  assert.deepEqual(out.map((t) => t.legs.length), [3, 3, 3, 3]);
  for (const t of out) assert.equal(new Set(t.legs.map((l) => l.matchId)).size, 3);
  assert.ok(out.flatMap((t) => t.legs).filter((l) => l.key.startsWith('BTTS')).length <= 1);
});

test('v23 pricing: double chance from the Polymarket moneyline No side; 1X2 / DC read at Polymarket over Bet365', () => {
  const mk = (title, price) => ({ type: 'moneyline', title, price });
  const { offers } = L.pmOffers([mk('Arsenal', 0.6), mk('Draw', 0.25), mk('Chelsea', 0.15)], 'Arsenal', 'Chelsea');
  const o = Object.fromEntries(offers.map((x) => [x.key, x.odds]));
  assert.ok(Math.abs(o['DC:1X'] - 1 / 0.85) < 0.02 && Math.abs(o['DC:X2'] - 1 / 0.4) < 0.02 && Math.abs(o['DC:12'] - 1 / 0.75) < 0.02, JSON.stringify(o));
  const best = L.bestOffers([{ key: '1X2:H', odds: 1.6, src: 'Bet365' }, { key: '1X2:H', odds: 1.66, src: 'Polymarket' }, { key: 'OU:2.5:O', odds: 1.8, src: 'Bet365' }, { key: 'OU:2.5:O', odds: 1.9, src: 'Polymarket' }, { key: 'DC:1X', odds: 1.2, src: 'Polymarket' }, { key: 'DC:1X', odds: 1.15, src: 'Bet365' }]);
  assert.deepEqual(best.get('1X2:H'), { odds: 1.66, src: 'Polymarket' });
  assert.deepEqual(best.get('DC:1X'), { odds: 1.2, src: 'Polymarket' });
  assert.deepEqual(best.get('OU:2.5:O'), { odds: 1.8, src: 'Bet365' }, 'other markets keep the lowest quote');
});

// ---- postponed ----
const KO = Date.UTC(2027, 0, 1, 15);
const espnPost = { header: { competitions: [{ status: { type: { name: 'STATUS_POSTPONED', state: 'post', completed: false } } }] } };
const lsEv = (h, a, ko, eps) => ({ T1: [{ Nm: h }], T2: [{ Nm: a }], Esd: new Date(ko).toISOString().replace(/[-:T]/g, '').slice(0, 14), Eps: eps, Tr1: '', Tr2: '' });
const leg = (extra = {}) => ({ matchId: '401880675', home: 'Colchester United', away: 'Rotherham United', kickoff: KO, key: 'OU:1.5:O', odds: 1.36, result: 'pending', ...extra });
const day = () => ({ date: '2027-01-01', tiers: [{ id: 'banker', legs: [leg(), { matchId: '2', home: 'Middlesbrough', away: 'Preston North End', kickoff: KO, key: 'AH:2.5:A', odds: 1.44, result: 'won', score: '1-1' }], total: 1.96, result: 'pending' }] });
const srcOf = (eps) => ({ summary: async () => espnPost, liveScore: async () => [lsEv('Colchester United', 'Rotherham United', KO, eps)], scoreboard: async () => [], pmSearch: async () => [], pmEvent: async () => ({ markets: [] }) });

test('v23 postponed: ESPN + LiveScore both say postponed -> void as soon as the match is due, tier on the other legs', async () => {
  const d = day();
  assert.equal((await gradeDay(d, srcOf('Postp.'), KO + H)).tiers[0].legs[0].result, 'pending', 'not due yet');
  const g = await gradeDay(d, srcOf('Postp.'), KO + FINISH_MS);
  assertResultsOnly(d, g);
  const [l] = g.tiers[0].legs;
  assert.equal(l.result, 'void'); assert.equal(l.voidReason, 'postponed');
  assert.equal(g.tiers[0].result, 'won', 'standard accumulator rule: the other leg decides');
  assert.equal(g.tiers[0].settled, 1.44, 'void leg counts 1.00');
  assert.equal(g.tiers[0].total, 1.96, 'published total never changes');
});

test('v23 postponed by one source only, or "cancelled" by both (Tijuana v Juarez was played): the v19 wait holds', async () => {
  const one = { ...srcOf(''), liveScore: async () => [] };
  assert.equal((await gradeDay(day(), one, KO + 6 * H)).tiers[0].legs[0].result, 'pending');
  const canc = { ...srcOf('Canc.'), summary: async () => ({ header: { competitions: [{ status: { type: { name: 'STATUS_CANCELED' } } }] } }) };
  assert.equal((await gradeDay(day(), canc, KO + 6 * H)).tiers[0].legs[0].result, 'pending');
  const late = await gradeDay(day(), canc, KO + CANCEL_WAIT_MS);
  assert.equal(late.tiers[0].legs[0].result, 'void'); assert.equal(late.tiers[0].legs[0].voidReason, 'cancelled');
});

test('v23 re-check: a void postponed leg that turns out played gets its result and loses the void reason', async () => {
  const g = await gradeDay(day(), srcOf('Postp.'), KO + FINISH_MS);
  const played = { summary: async () => ({ header: { competitions: [{ status: { type: { name: 'STATUS_FULL_TIME', completed: true, detail: 'FT' } }, competitors: [{ homeAway: 'home', score: '2', linescores: [{ displayValue: '1' }, { displayValue: '1' }] }, { homeAway: 'away', score: '1', linescores: [{ displayValue: '0' }, { displayValue: '1' }] }] }] } }), liveScore: async () => [], scoreboard: async () => [] };
  const r = await recheckVoids(g, played, KO + 20 * H);
  assertResultsOnly(g, r, { allowVoidFix: true });
  assert.equal(r.tiers[0].legs[0].result, 'won'); assert.equal(r.tiers[0].legs[0].voidReason, undefined);
  assert.equal(r.tiers[0].settled, undefined);
});

test('v23 UI: a void leg reads "Void · postponed" in the app and on the tips page, never "Awaiting"', async () => {
  for (const f of ['../docs/js/combo.js', '../docs/js/tips-pages.js']) {
    const s = await readFile(new URL(f, import.meta.url), 'utf8');
    assert.match(s, /r === 'void' && l\.voidReason \? ` · \$\{esc\(l\.voidReason\)\}`/, f);
  }
});

test('v23 pre-publish: a match ESPN or LiveScore already lists as postponed is skipped', async () => {
  const an = [am('a', 'E2', KO, [['OU:1.5:O', 1.3, 0.8]]), am('b', 'E2', KO, [['OU:1.5:O', 1.3, 0.8]]), am('c', 'E2', KO, [['OU:1.5:O', 1.3, 0.8]])];
  const src = { liveScore: async () => [lsEv('Hb', 'Ab', KO, 'Postp.'), lsEv('Hc', 'Ac', KO, 'NS')] };
  const off = await offMatches(src, an, [espnPost, null, null], an.map((a) => a.match), KO - 5 * H, KO + 10 * H);
  assert.deepEqual([...off].sort(), ['a', 'b']);
  assert.ok(!L.eligible({ state: 'pre', statusName: 'STATUS_POSTPONED', kickoff: KO }, KO - H, KO + H));
});

test('v23 2027-01-01 file: Colchester v Rotherham is void (postponed), every pick unchanged', async () => {
  const d = JSON.parse(await readFile(new URL('../docs/data/combos/2027-01-01.json', import.meta.url), 'utf8'));
  const l = d.tiers[0].legs.find((x) => x.home === 'Colchester United');
  assert.equal(l.result, 'void'); assert.equal(l.voidReason, 'postponed');
  assert.equal(l.pick, 'Over 1.5 goals'); assert.equal(l.odds, 1.36);
  assert.deepEqual(d.tiers.map((t) => t.legs.length), [2, 2, 2, 2]);
  assert.ok(d.tiers.every((t) => t.result === 'lost'));
});
