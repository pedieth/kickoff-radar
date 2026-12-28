// Daily Combo, other sports: NBA moneyline and tennis match winner parsing, de-vig, tier gates, mixing with football,
// grading and void rules, the learn cells and the sport mark. All offline.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../docs/js/combo-lib.js';
import * as S from '../docs/js/combo-sports.js';
import { gatherOther, nbaOut } from '../docs/js/combo-data.js';
import { legFinal, gradeDay } from '../scripts/combo-daily.mjs';
import { ownObs } from '../scripts/learn/learn-lib.mjs';

const near = (a, b, eps = 1e-3) => assert.ok(Math.abs(a - b) <= eps, `${a} ≈ ${b}`);
const T0 = Date.UTC(2026, 11, 28, 9, 31);

const nbaEvent = (id, home, away, iso, { hml = '-131', aml = '+111', state = 'pre', name = 'STATUS_SCHEDULED', hs, as } = {}) => ({
  id, date: iso,
  competitions: [{
    status: { type: { state, name, completed: state === 'post' } },
    competitors: [
      { homeAway: 'home', score: hs, team: { id: `${home}id`, displayName: home, abbreviation: home.slice(0, 3).toUpperCase() } },
      { homeAway: 'away', score: as, team: { id: `${away}id`, displayName: away, abbreviation: away.slice(0, 3).toUpperCase() } },
    ],
    odds: hml ? [{ provider: { name: 'Draft Kings' }, moneyline: { home: { close: { odds: hml } }, away: { close: { odds: aml } } } }] : [],
  }],
});

const tComp = (id, a, b, iso, { done = false, winner = null, note = '' } = {}) => ({
  id, date: iso, round: { displayName: 'Round 1' },
  status: { type: { state: done ? 'post' : 'pre', completed: done, name: done ? 'STATUS_FINAL' : 'STATUS_SCHEDULED', detail: done ? 'Final' : '' } },
  notes: note ? [{ text: note }] : [],
  competitors: [
    { homeAway: 'home', winner: done ? winner === a : undefined, athlete: { displayName: a, shortName: `${a[0]}. ${a.split(' ').slice(-1)[0]}` } },
    { homeAway: 'away', winner: done ? winner === b : undefined, athlete: { displayName: b, shortName: `${b[0]}. ${b.split(' ').slice(-1)[0]}` } },
  ],
});
const tEvent = (comps) => [{ id: 'e1', name: 'Brisbane International', date: '2026-12-28T00:00Z', groupings: [{ grouping: { displayName: "Men's Singles" }, competitions: comps }, { grouping: { displayName: "Men's Doubles" }, competitions: [tComp('d1', 'X Y', 'Z W', '2026-12-28T12:00Z')] }] }];

/* ---------- parsing ---------- */

test('parseNbaEvent reads teams, kickoff and the DraftKings moneyline', () => {
  const g = S.parseNbaEvent(nbaEvent('401', 'Los Angeles Lakers', 'Memphis Grizzlies', '2026-12-29T01:00Z'));
  assert.equal(g.id, 'nba:401');
  assert.equal(g.sport, 'basketball');
  assert.equal(g.home.name, 'Los Angeles Lakers');
  assert.equal(g.kickoff, Date.parse('2026-12-29T01:00Z'));
  near(g.dk.h, 1 + 100 / 131); near(g.dk.a, 2.11);
  assert.equal(S.parseNbaEvent(nbaEvent('402', 'A', 'B', '2026-12-29T01:00Z', { hml: null })).dk, null);
  assert.equal(S.parseNbaEvent({}), null);
});

test('parseTennis keeps singles, flags a recent retirement or walkover, counts matches this week', () => {
  const ev = tEvent([
    tComp('1', 'Jannik Sinner', 'Alex Michelsen', '2026-12-28T12:00Z'),
    tComp('2', 'Ben Shelton', 'Tomas Machac', '2026-12-26T10:00Z', { done: true, winner: 'Ben Shelton', note: 'Shelton bt Machac 6-3 2-0 ret.' }),
    tComp('3', 'Jannik Sinner', 'Lorenzo Musetti', '2026-12-27T10:00Z', { done: true, winner: 'Jannik Sinner', note: 'Sinner bt Musetti 6-4 6-4' }),
  ]);
  const T = S.parseTennis(ev, 'tennis/atp', T0);
  assert.equal(T.matches.length, 1);
  assert.equal(T.matches[0].id, 'ten:1');
  assert.equal(T.matches[0].league.name, 'ATP Brisbane International');
  assert.ok(T.flagged.has('Tomas Machac'));
  assert.ok(!T.flagged.has('Ben Shelton'));
  assert.equal(T.load.get('Jannik Sinner'), 1);
});

test('sameplayer matches accents and initials but not different players', () => {
  assert.ok(S.sameplayer('Tomás Machác', 'Tomas Machac'));
  assert.ok(S.sameplayer('J. Sinner', 'Jannik Sinner'));
  assert.ok(!S.sameplayer('Coco Gauff', 'Iga Swiatek'));
});

test('pmPairs and pmHomeProb orient the Polymarket price to the ESPN home side', () => {
  const pairs = S.pmPairs([
    { type: 'moneyline', price: 0.3, outcomes: '["Grizzlies","Lakers"]', eventTitle: 'Grizzlies vs. Lakers', kickoff: Date.parse('2026-12-29T01:00Z') },
    { type: 'moneyline', price: null, outcomes: ['A', 'B'] },
    { type: 'totals', price: 0.5, outcomes: ['Over', 'Under'] },
  ]);
  assert.equal(pairs.length, 1);
  const g = S.parseNbaEvent(nbaEvent('401', 'Los Angeles Lakers', 'Memphis Grizzlies', '2026-12-29T01:00Z'));
  near(S.pmHomeProb(pairs, g, S.nbaSim), 0.7);
  assert.equal(S.pmHomeProb(pairs, { ...g, kickoff: g.kickoff + 12 * 3600e3 }, S.nbaSim), null);
});

/* ---------- de-vig and legs ---------- */

test('analyseOther de-vigs DraftKings when Polymarket is missing and offers the lowest quote', () => {
  const g = S.parseNbaEvent(nbaEvent('401', 'Los Angeles Lakers', 'Memphis Grizzlies', '2026-12-29T01:00Z'));
  const a = S.analyseOther({ match: g });
  const [ph] = L.devig([g.dk.h, g.dk.a]);
  assert.equal(a.sharpSrc, 'DraftKings');
  near(a.legs[0].market, ph); near(a.legs[0].prob + a.legs[1].prob, 1);
  assert.equal(a.legs[0].key, 'BML:H');
  const b = S.analyseOther({ match: g, pmHome: 0.6 });
  assert.equal(b.sharpSrc, 'Polymarket');
  near(b.legs[0].market, 0.6);
  assert.equal(b.legs[0].odds, Math.round(Math.min(1 / 0.6, g.dk.h) * 100) / 100);
  assert.ok(/home court/.test(b.legs[0].reason) && /market 60%/.test(b.legs[0].reason));
});

test('analyseOther records info factors and skips a tennis player who just retired', () => {
  const g = S.parseNbaEvent(nbaEvent('401', 'Los Angeles Lakers', 'Memphis Grizzlies', '2026-12-29T01:00Z'));
  const a = S.analyseOther({ match: g, pmHome: 0.6, injuries: { home: 1, away: 3 }, b2b: { home: 0, away: 1 } });
  assert.deepEqual(a.legs[0].f, { b2b: 1, out: 2 });
  assert.equal(a.legs[0].prob, 0.6); // factors are info only, never added
  assert.ok(/MEM on a back-to-back/.test(a.legs[0].reason));
  const T = S.parseTennis(tEvent([tComp('1', 'Tomas Machac', 'Alex Michelsen', '2026-12-28T12:00Z'), tComp('2', 'Ben Shelton', 'Tomas Machac', '2026-12-26T10:00Z', { done: true, winner: 'Ben Shelton', note: 'w/o' })]), 'tennis/atp', T0);
  assert.equal(S.analyseOther({ match: T.matches[0], pmHome: 0.8, flagged: T.flagged }), null);
  assert.equal(S.analyseOther({ match: { ...T.matches[0] }, pmHome: null }), null);
});

test('learned nudge applies per sport x market x band cell and stays capped', () => {
  const learned = L.loadLearned({ v: 1, version: 2, adj: { 'BML:A|wild': 0.09 } });
  assert.ok(learned);
  const g = S.parseNbaEvent(nbaEvent('401', 'A Team', 'B Team', '2026-12-29T01:00Z', { hml: '-120', aml: '+100' }));
  const a = S.analyseOther({ match: g, pmHome: 0.53, learned });
  const away = a.legs.find((l) => l.key === 'BML:A');
  assert.equal(L.learnCell('BML:A', away.odds), 'BML:A|wild');
  near(away.learn, L.LEARN_CAP); near(away.prob, 0.47 + L.LEARN_CAP);
});

/* ---------- selection mixing ---------- */

const footA = (id, legs, lg = 'Serie B') => ({ match: { id, league: { id: lg, name: lg, order: 5 }, home: { name: `H${id}`, short: `H${id}` }, away: { name: `A${id}`, short: `A${id}` }, kickoff: T0 + 3600e3 }, legs: legs.map(([key, odds, prob]) => ({ key, odds, prob, ev: prob * odds - 1, market: prob, model: null, injury: 0, move: 0, weather: 0, learn: 0, reason: 'r' })) });
const otherA = (id, sport, key, odds, prob) => ({ sport, match: { id, sport, league: { id: sport, name: sport === 'tennis' ? 'ATP Brisbane' : 'NBA', order: 2 }, home: { name: 'P1', short: 'P1' }, away: { name: 'P2', short: 'P2' }, kickoff: T0 + 7200e3, espnId: id.split(':')[1], path: sport === 'tennis' ? 'tennis/atp' : 'basketball/nba' }, legs: [{ key, odds, prob, ev: prob * odds - 1, market: prob, model: null, injury: 0, move: 0, weather: 0, learn: 0, reason: 'r', f: {} }] });

test('tennis enters only in its backtested price bands (1.10-1.39, 1.70 up), paired with football by probability', () => {
  const an = [
    footA('f1', [['OU:1.5:O', 1.45, 0.70]], 700), footA('f2', [['OU:2.5:U', 1.46, 0.69]], 740),
    otherA('ten:1', 'tennis', 'TML:H', 1.36, 0.76),
    otherA('ten:2', 'tennis', 'TML:H', 1.5, 0.68),
  ];
  const tiers = L.selectCombo(an, { seed: 'x' });
  const easy = tiers[0];
  assert.deepEqual(easy.legs.map((l) => l.matchId).sort(), ['f1', 'ten:1']);
  const ten = easy.legs.find((l) => l.matchId === 'ten:1');
  assert.equal(ten.sport, 'tennis');
  assert.equal(ten.market, 'Match winner');
  assert.equal(ten.pick, 'P1 to win');
  assert.ok(tiers.every((t) => t.legs.every((l) => l.matchId !== 'ten:2')), 'tennis at 1.50 (its weak band) never used');
  assert.ok(!L.sportLegOk('tennis', 1.5) && L.sportLegOk('tennis', 1.36) && L.sportLegOk('tennis', 1.8));
});

test('NBA moneyline only at 2.00 and up (its backtested band), at most one leg per game, sharing with football by probability', () => {
  const an = [
    otherA('nba:1', 'basketball', 'BML:A', 2.5, 0.41),
    otherA('nba:2', 'basketball', 'BML:A', 1.42, 0.7),
    footA('f1', [['BTTS:N', 2.9, 0.36]], 700),
    footA('f2', [['1X2:A', 2.8, 0.37]], 740),
  ];
  const tiers = L.selectCombo(an, { seed: 'x', tiers: [L.TIERS[3]] });
  const wild = tiers.find((t) => t.id === 'wild');
  assert.deepEqual(wild.legs.map((l) => l.matchId).sort(), ['f2', 'nba:1']);
  const nba = wild.legs.find((l) => l.matchId === 'nba:1');
  assert.equal(nba.sport, 'basketball');
  assert.equal(nba.espnId, '1');
  assert.ok(tiers.every((t) => t.legs.every((l) => l.matchId !== 'nba:2')));
  assert.ok(L.sportAllowed('football', 'value') && !L.sportAllowed('tennis', 'value') && !L.sportAllowed('basketball', 'banker'));
  assert.ok(!L.sportLegOk('basketball', 1.42) && L.sportLegOk('basketball', 2.5) && L.sportLegOk('football', 1.42));
});

/* ---------- grading and void rules ---------- */

test('gradeLeg settles BML and TML; nbaFinal counts overtime; tennis retirement and walkover are void', () => {
  assert.equal(L.gradeLeg('BML:H', { h: 110, a: 108 }), 'won');
  assert.equal(L.gradeLeg('BML:A', { h: 110, a: 108 }), 'lost');
  assert.equal(L.gradeLeg('TML:A', { h: 0, a: 1 }), 'won');
  assert.equal(L.gradeLeg('TML:A', { h: 1, a: 1 }), null);
  const fin = nbaEvent('401', 'A', 'B', '2026-12-29T01:00Z', { state: 'post', name: 'STATUS_FINAL', hs: '121', as: '118' });
  assert.deepEqual(S.nbaFinal(fin), { ft: { h: 121, a: 118 } });
  assert.deepEqual(S.nbaFinal({ header: fin }), { ft: { h: 121, a: 118 } });
  assert.deepEqual(S.nbaFinal(nbaEvent('402', 'A', 'B', 'x', { name: 'STATUS_POSTPONED' })), { void: true });
  assert.equal(S.nbaFinal(nbaEvent('403', 'A', 'B', 'x')), null);
  const ev = tEvent([
    tComp('1', 'Jannik Sinner', 'Alex Michelsen', '2026-12-28T12:00Z', { done: true, winner: 'Alex Michelsen', note: 'Michelsen bt Sinner 7-6 6-4' }),
    tComp('2', 'Ben Shelton', 'Tomas Machac', '2026-12-28T10:00Z', { done: true, winner: 'Ben Shelton', note: 'Shelton bt Machac 6-3 2-0 ret.' }),
    tComp('3', 'Coco Gauff', 'Iga Swiatek', '2026-12-28T10:00Z', { done: true, winner: 'Coco Gauff', note: 'Gauff w/o' }),
    tComp('4', 'Holger Rune', 'Jack Draper', '2026-12-28T10:00Z'),
  ]);
  assert.deepEqual(S.tennisFinal(ev, '1'), { ft: { h: 0, a: 1 } });
  assert.deepEqual(S.tennisFinal(ev, '2'), { void: true });
  assert.deepEqual(S.tennisFinal(ev, '3'), { void: true });
  assert.equal(S.tennisFinal(ev, '4'), null);
  assert.equal(S.tennisFinal(ev, '99'), null);
});

test('gradeDay routes NBA to its summary and tennis to its scoreboard, and a void leg does not sink the tier', async () => {
  const ko = Date.parse('2026-12-28T12:00Z');
  const day = { date: '2026-12-28', tiers: [{ id: 'wild', name: 'Extreme', legs: [
    { matchId: 'nba:401', espnId: '401', sport: 'basketball', path: 'basketball/nba', key: 'BML:H', kickoff: ko, result: 'pending' },
    { matchId: 'ten:2', espnId: '2', sport: 'tennis', path: 'tennis/atp', key: 'TML:H', kickoff: ko, result: 'pending' },
  ] }] };
  const calls = [];
  const src = {
    summary: () => { throw new Error('football summary must not be called'); },
    sportSummary: async (path, id) => { calls.push([path, id]); return { header: nbaEvent(id, 'A', 'B', 'x', { state: 'post', name: 'STATUS_FINAL', hs: '99', as: '90' }) }; },
    sport: async (path, dates) => { calls.push([path, dates.join(',')]); return tEvent([tComp('2', 'Ben Shelton', 'Tomas Machac', '2026-12-28T10:00Z', { done: true, winner: 'Ben Shelton', note: 'ret.' })]); },
  };
  const g = await gradeDay(day, src, ko + 5 * 3600e3);
  assert.deepEqual(g.tiers[0].legs.map((l) => l.result), ['won', 'void']);
  assert.equal(g.tiers[0].result, 'won');
  assert.deepEqual(calls[0], ['basketball/nba', '401']);
  assert.deepEqual(calls[1], ['tennis/atp', '20261228,20261229']);
  assert.equal(await legFinal({ sport: 'tennis', path: 'tennis/atp', espnId: '2', kickoff: ko }, {}), null);
});

/* ---------- gathering ---------- */

test('gatherOther builds NBA legs from ESPN + Polymarket, notes back-to-backs and injuries, and tennis only with a Polymarket price', async () => {
  const end = L.comboDay(T0).picksEnd;
  const src = {
    gamma: async (pq) => (pq.includes('tag_id=745')
      ? [{ sportsMarketType: 'moneyline', outcomes: '["Grizzlies","Lakers"]', bestBid: 0.29, bestAsk: 0.31, liquidityNum: 9000, acceptingOrders: true, gameStartTime: '2026-12-29 01:00:00+00', events: [{ id: 'e', title: 'Grizzlies vs. Lakers' }] }]
      : pq.includes('tag_id=101232') ? [{ sportsMarketType: 'moneyline', outcomes: '["Jannik Sinner","Alex Michelsen"]', bestBid: 0.88, bestAsk: 0.9, liquidityNum: 9000, acceptingOrders: true, gameStartTime: '2026-12-28 12:00:00+00', events: [{ id: 't', title: 'Sinner vs. Michelsen' }] }] : []),
    sport: async (path) => {
      if (path === 'basketball/nba') return [
        nbaEvent('401', 'Los Angeles Lakers', 'Memphis Grizzlies', '2026-12-29T01:00Z'),
        nbaEvent('400', 'Memphis Grizzlies', 'Utah Jazz', '2026-12-28T01:00Z', { state: 'post', name: 'STATUS_FINAL', hs: '100', as: '90' }),
        nbaEvent('409', 'Boston Celtics', 'Utah Jazz', '2026-12-29T04:00Z'),
      ];
      if (path === 'tennis/atp') return tEvent([tComp('1', 'Jannik Sinner', 'Alex Michelsen', '2026-12-28T12:00Z'), tComp('5', 'Holger Rune', 'Jack Draper', '2026-12-28T13:00Z')]);
      return [];
    },
    nbaInjuries: async () => ({ injuries: [{ displayName: 'Los Angeles Lakers', injuries: [{ status: 'Out' }, { status: 'Day-To-Day' }] }] }),
  };
  const out = await gatherOther(src, { now: T0, end });
  assert.deepEqual(out.map((a) => a.match.id).sort(), ['nba:401', 'ten:1']);
  const nba = out.find((a) => a.sport === 'basketball');
  near(nba.legs[0].market, 0.7);
  assert.deepEqual(nba.info.b2b, { home: 0, away: 1 });
  assert.deepEqual(nba.info.injuries, { home: 1, away: 0 });
  const ten = out.find((a) => a.sport === 'tennis');
  near(ten.legs[0].market, 0.89);
  assert.deepEqual(await gatherOther({}, { now: T0, end }), []);
  assert.deepEqual([...nbaOut({ injuries: [{ displayName: 'X', injuries: [{ status: 'Out' }, { status: 'out' }] }] })], [['X', 2]]);
});

/* ---------- learn loop and UI ---------- */

test('own observations carry the sport; learned.json accepts sport cells', () => {
  const obs = ownObs([{ tiers: [{ legs: [
    { key: 'TML:H', odds: 1.2, prob: 0.85, result: 'won', sig: { learn: 0 }, sport: 'tennis' },
    { key: 'OU:2.5:O', odds: 2.1, prob: 0.48, result: 'lost', sig: { learn: 0 } },
  ] }] }]);
  assert.deepEqual(obs.map((o) => o.sport), ['tennis', 'football']);
  assert.ok(L.loadLearned({ v: 1, adj: { 'TML:H|banker': 0.01, 'BML:A|wild': -0.01 } }));
  assert.equal(L.sportOf('BML:H'), 'basketball');
  assert.equal(L.sportOf('DC:1X'), 'football');
  assert.equal(L.marketName('TML:A'), 'Match winner');
  assert.equal(L.legLabel('BML:A', 'LAL', 'MEM'), 'MEM to win');
});

test('sport mark: one small labelled icon per pick, football by default', async () => {
  const { sportMark } = await import('../docs/js/combo.js');
  assert.match(sportMark('tennis'), /aria-label="Tennis"/);
  assert.match(sportMark('basketball'), /sp-basketball/);
  assert.match(sportMark(undefined), /aria-label="Football"/);
  assert.ok(!sportMark('tennis').includes('\u2014'));
});
