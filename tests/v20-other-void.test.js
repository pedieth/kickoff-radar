// v20 regression (2026-12-31): the v19 void rule now covers NBA and tennis legs too. ESPN's postponed / cancelled
// status never voids a leg by itself: the same sides under another ESPN event (listed day +-1, any time), LiveScore's
// basketball / tennis feed and Polymarket's moneyline resolution (found by both names + date) are cross-checked, and any
// final wins. Void only on a Polymarket fair-price (void) resolution, a retirement / walkover as the market defines it,
// a cancellation with no final 36 hours after the listed start, or the 4-day limit. Void NBA / tennis legs of the last
// 7 days are re-checked. Real data: Celtics 134-120 Cavaliers (29 Dec 2026 01:00 UTC, LiveScore + Polymarket 1558645),
// Six Kings Slam Alcaraz bt Zverev (30 Dec 2026, LiveScore + Polymarket 1636994). All offline.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdtemp } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import * as S from '../docs/js/combo-sports.js';
import { legFinal, otherFinal, gradeDay, gradeAll, recheckVoids, assertResultsOnly, pmOtherIds, CANCEL_WAIT_MS } from '../scripts/combo-daily.mjs';

const H = 3600e3, D = 86400e3;
const FX = JSON.parse(await readFile(new URL('./fixtures/v20-nba-tennis-2026-12.json', import.meta.url), 'utf8'));
const NBA_KO = Date.UTC(2026, 11, 29, 1, 0);   // Celtics v Cavaliers, listed tip-off
const TEN_KO = Date.UTC(2026, 11, 30, 17, 0);  // Six Kings Slam: Alcaraz v Zverev

const nbaLeg = (x = {}) => ({ matchId: 'nba:401810001', espnId: '401810001', sport: 'basketball', path: 'basketball/nba', league: 'NBA',
  home: 'Boston Celtics', away: 'Cleveland Cavaliers', homeShort: 'Celtics', awayShort: 'Cavaliers', kickoff: NBA_KO, key: 'BML:H', odds: 1.45, src: 'Polymarket', basis: 'Polymarket', result: 'pending', ...x });
const tenLeg = (x = {}) => ({ matchId: 'ten:177001', espnId: '177001', sport: 'tennis', path: 'tennis/atp', league: 'ATP Six Kings Slam',
  home: 'Carlos Alcaraz', away: 'Alexander Zverev', homeShort: 'C. Alcaraz', awayShort: 'A. Zverev', kickoff: TEN_KO, key: 'TML:H', odds: 1.3, src: 'Polymarket', basis: 'Polymarket', result: 'pending', ...x });

const nbaComp = (id, home, away, t, name, completed, hs = '', as = '') => ({ id, date: new Date(t).toISOString(), competitions: [{ date: new Date(t).toISOString(),
  status: { type: { name, completed } }, competitors: [{ homeAway: 'home', score: hs, team: { displayName: home } }, { homeAway: 'away', score: as, team: { displayName: away } }] }] });
const POSTPONED = { header: { competitions: nbaComp('401810001', 'Boston Celtics', 'Cleveland Cavaliers', NBA_KO, 'STATUS_POSTPONED', false).competitions } };
const tComp = (id, a, b, t, { name = 'STATUS_FINAL', completed = true, winner = null, note = '' } = {}) => ({ id, date: new Date(t).toISOString(),
  status: { type: { name, completed, detail: completed ? 'Final' : '' } }, notes: note ? [{ text: note }] : [],
  competitors: [{ homeAway: 'home', winner: completed ? winner === a : undefined, athlete: { displayName: a } }, { homeAway: 'away', winner: completed ? winner === b : undefined, athlete: { displayName: b } }] });
const tBoard = (comps) => [{ id: 'e', groupings: [{ grouping: { displayName: "Men's Singles" }, competitions: comps }] }];
const T_CANCEL = tComp('177001', 'Carlos Alcaraz', 'Alexander Zverev', TEN_KO, { name: 'STATUS_CANCELED', completed: false });

const ymd = (ms) => new Date(ms).toISOString().slice(0, 10).replace(/-/g, '');
const pm = (calls = [], { search = FX.search, events = FX.events } = {}) => ({
  pmSearch: async (q) => { calls.push(`search:${q}`); return search[q] || []; },
  pmEvent: async (id) => { calls.push(`pm:${id}`); return events[id] || { markets: [] }; },
});
const ls = (byDay) => async (sport, d) => byDay[`${sport}|${d}`] || [];
const day = (legs, date = '2026-12-29') => ({ date, tiers: [{ id: 'wild', name: 'Extreme', legs, result: 'pending' }] });

/* ---------- NBA ---------- */

test('NBA: ESPN postponed alone is a status; pending before 36h, void after 36h, and void at the 4-day limit', async () => {
  const src = { sportSummary: async () => POSTPONED, sport: async () => [], liveScore: async () => [], ...pm([], { search: {} }) };
  assert.deepEqual(await legFinal(nbaLeg(), src), { cancelled: true, src: 'ESPN' });
  assert.equal((await gradeDay(day([nbaLeg()]), src, NBA_KO + 10 * H)).tiers[0].legs[0].result, 'pending', 'ESPN alone never voids');
  assert.equal((await gradeDay(day([nbaLeg()]), src, NBA_KO + CANCEL_WAIT_MS - 1)).tiers[0].legs[0].result, 'pending');
  assert.equal((await gradeDay(day([nbaLeg()]), src, NBA_KO + CANCEL_WAIT_MS)).tiers[0].legs[0].result, 'void');
  const silent = { sportSummary: async () => ({ header: { competitions: nbaComp('x', 'Boston Celtics', 'Cleveland Cavaliers', NBA_KO, 'STATUS_IN_PROGRESS', false).competitions } }) };
  assert.equal((await gradeDay(day([nbaLeg()]), silent, NBA_KO + 3 * D)).tiers[0].legs[0].result, 'pending');
  assert.equal((await gradeDay(day([nbaLeg()]), silent, NBA_KO + 4 * D)).tiers[0].legs[0].result, 'void', '4-day limit');
});

test('NBA: ESPN postponed but the game is final under another ESPN event the next day (sides swapped) -> graded', async () => {
  const calls = [];
  const src = {
    sportSummary: async () => POSTPONED,
    sport: async (path, dates) => { calls.push(`${path}|${dates.join(',')}`); return [
      nbaComp('401810001', 'Boston Celtics', 'Cleveland Cavaliers', NBA_KO, 'STATUS_POSTPONED', false),
      nbaComp('401810777', 'Los Angeles Clippers', 'Los Angeles Lakers', NBA_KO + 20 * H, 'STATUS_FINAL', true, '99', '98'),
      nbaComp('401810999', 'Cleveland Cavaliers', 'Boston Celtics', NBA_KO + 20 * H, 'STATUS_FINAL', true, '101', '110'),
    ]; },
  };
  assert.deepEqual(await legFinal(nbaLeg(), src), { ft: { h: 110, a: 101 }, src: 'ESPN' });
  assert.deepEqual(calls, [`basketball/nba|${ymd(NBA_KO - D)},${ymd(NBA_KO)},${ymd(NBA_KO + D)}`]);
  const g = await gradeDay(day([nbaLeg()]), src, NBA_KO + 22 * H);
  assert.equal(g.tiers[0].legs[0].result, 'won');
  assert.equal(g.tiers[0].legs[0].score, '110-101');
});

test('NBA: ESPN canceled, LiveScore has the real final (Celtics 134-120 Cavaliers, 29 Dec) -> won; overtime finals count', async () => {
  const src = { sportSummary: async () => POSTPONED, sport: async () => [], liveScore: ls({ [`basketball|${ymd(NBA_KO)}`]: FX.liveScoreNba20261229 }) };
  assert.deepEqual(await legFinal(nbaLeg(), src), { ft: { h: 134, a: 120 }, src: 'LiveScore' });
  assert.deepEqual(await legFinal(nbaLeg({ key: 'BML:A' }), src), { ft: { h: 134, a: 120 }, src: 'LiveScore' });
  const ot = [{ Esd: 20261229010000, Eps: 'AOT', Tr1: '118', Tr2: '121', T1: [{ Nm: 'Boston Celtics' }], T2: [{ Nm: 'Cleveland Cavaliers' }] }];
  assert.deepEqual(S.lsOther(ot, nbaLeg(), (await import('../docs/js/combo-lib.js')).lsTime, 36 * H), { ft: { h: 118, a: 121 }, src: 'LiveScore' });
  const g = await gradeDay(day([nbaLeg(), nbaLeg({ key: 'BML:A', matchId: 'nba:401810001' })]), src, NBA_KO + 5 * H);
  assert.deepEqual(g.tiers[0].legs.map((l) => l.result), ['won', 'lost']);
});

test('NBA: ESPN canceled, nothing on score feeds: Polymarket moneyline (event 1558645, found by names + date) settles it', async () => {
  const calls = [];
  const src = { sportSummary: async () => POSTPONED, sport: async () => [], liveScore: async () => [], ...pm(calls) };
  assert.deepEqual(await legFinal(nbaLeg(), src), { results: { 'BML:H': 'won' }, src: 'Polymarket' });
  assert.deepEqual(await legFinal(nbaLeg({ key: 'BML:A' }), src, ['BML:A']), { results: { 'BML:A': 'lost' }, src: 'Polymarket' });
  assert.ok(calls.includes('search:Celtics Cavaliers') && calls.includes('pm:1558645'));
  assert.ok(!calls.includes('pm:64033'), 'an older meeting of the same teams is not this game');
  assert.deepEqual(await pmOtherIds(nbaLeg({ kickoff: NBA_KO + 5 * D }), pm()), [], 'another date is another game');
  assert.deepEqual(await pmOtherIds(nbaLeg({ pmEvents: ['own'] }), pm()), ['own'], 'own ids first');
  const g = await gradeDay(day([nbaLeg()]), src, NBA_KO + 6 * H);
  assert.equal(g.tiers[0].legs[0].result, 'won');
  assert.equal(g.tiers[0].legs[0].score, undefined, 'Polymarket has no score; none is invented');
});

test('NBA: a Polymarket fair-price (50-50) resolution is void at once; a proposed one is not final', async () => {
  const ev = (prices, extra = {}) => ({ '1558645': { ...FX.events['1558645'], markets: FX.events['1558645'].markets.map((m) => (m.sportsMarketType === 'moneyline' ? { ...m, outcomePrices: prices, ...extra } : m)) } });
  const fifty = { sportSummary: async () => POSTPONED, sport: async () => [], liveScore: async () => [], ...pm([], { events: ev('["0.5", "0.5"]') }) };
  assert.deepEqual(await legFinal(nbaLeg(), fifty), { void: true, src: 'Polymarket' });
  assert.equal((await gradeDay(day([nbaLeg()]), fifty, NBA_KO + 3 * H)).tiers[0].legs[0].result, 'void');
  const proposed = { sportSummary: async () => POSTPONED, sport: async () => [], liveScore: async () => [], ...pm([], { events: ev('["0", "1"]', { resolutionStatus: 'proposed' }) }) };
  assert.deepEqual(await legFinal(nbaLeg(), proposed), { cancelled: true, src: 'ESPN' });
});

test('NBA names: nickname must agree (Lakers never stand in for Clippers); either order', () => {
  assert.ok(S.sameNba('Lakers', 'Los Angeles Lakers'));
  assert.ok(!S.sameNba('Los Angeles Clippers', 'Los Angeles Lakers'));
  assert.ok(S.sameNba('Trail Blazers', 'Portland Trail Blazers'));
  assert.ok(S.sameNba('76ers', 'Philadelphia 76ers'));
  const lakers = [{ Esd: 20261229010000, Eps: 'FT', Tr1: '100', Tr2: '90', T1: [{ Nm: 'Los Angeles Clippers' }], T2: [{ Nm: 'Cleveland Cavaliers' }] }];
  assert.equal(S.lsOther(lakers, nbaLeg({ home: 'Los Angeles Lakers' }), () => NBA_KO, 36 * H), null);
});

/* ---------- tennis ---------- */

test('tennis: ESPN canceled, LiveScore has the final (Alcaraz bt Zverev, Six Kings Slam 30 Dec) -> won; pending/void timing as NBA', async () => {
  const src = { sport: async () => tBoard([T_CANCEL]), liveScore: ls({ [`tennis|${ymd(TEN_KO)}`]: FX.liveScoreTennis20261230 }) };
  assert.deepEqual(await legFinal(tenLeg(), src), { ft: { h: 1, a: 0 }, src: 'LiveScore' });
  assert.equal((await gradeDay(day([tenLeg()], '2026-12-30'), src, TEN_KO + 3 * H)).tiers[0].legs[0].result, 'won');
  const none = { sport: async () => tBoard([T_CANCEL]), liveScore: async () => [], ...pm([], { search: {} }) };
  assert.deepEqual(await legFinal(tenLeg(), none), { cancelled: true, src: 'ESPN' });
  assert.equal((await gradeDay(day([tenLeg()], '2026-12-30'), none, TEN_KO + 20 * H)).tiers[0].legs[0].result, 'pending');
  assert.equal((await gradeDay(day([tenLeg()], '2026-12-30'), none, TEN_KO + 36 * H)).tiers[0].legs[0].result, 'void');
});

test('tennis: ESPN canceled, Polymarket (event 1636994, title "Six Kings Slam: Carlos Alcaraz vs. Alexander Zverev") resolved Alcaraz', async () => {
  const calls = [];
  const src = { sport: async () => tBoard([T_CANCEL]), liveScore: async () => [], ...pm(calls) };
  assert.deepEqual(await legFinal(tenLeg(), src), { ft: { h: 1, a: 0 }, src: 'Polymarket' });
  assert.deepEqual(await legFinal(tenLeg({ key: 'TML:A' }), src), { ft: { h: 1, a: 0 }, src: 'Polymarket' });
  assert.ok(calls.includes('search:Alcaraz Zverev') && calls.includes('pm:1636994'));
  const g = await gradeDay(day([tenLeg(), tenLeg({ key: 'TML:A' })], '2026-12-30'), src, TEN_KO + 3 * H);
  assert.deepEqual(g.tiers[0].legs.map((l) => l.result), ['won', 'lost']);
});

test('tennis: same match under another ESPN id the next day; doubles and other players never match', async () => {
  const board = tBoard([T_CANCEL,
    tComp('177050', 'Carlos Alcaraz', 'Alexander Bublik', TEN_KO + 20 * H, { winner: 'Alexander Bublik' }),
    tComp('177099', 'Alexander Zverev', 'Carlos Alcaraz', TEN_KO + 20 * H, { winner: 'Alexander Zverev' })]);
  assert.deepEqual(await otherFinal(tenLeg(), { sport: async () => board }), { ft: { h: 0, a: 1 }, src: 'ESPN' });
  const dbl = [{ Esd: 20261230170000, Eps: 'FT', Ewt: 1, T1: [{ Nm: 'Carlos Alcaraz' }, { Nm: 'X' }], T2: [{ Nm: 'Alexander Zverev' }, { Nm: 'Y' }] }];
  assert.equal(S.lsOther(dbl, tenLeg(), () => TEN_KO, 36 * H), null);
  assert.ok(S.samePlayerLoose('Alcaraz', 'Carlos Alcaraz'));
  assert.ok(!S.samePlayerLoose('Sascha Zverev', 'Mischa Zverev'));
});

test('tennis retirement / walkover follow the market: Polymarket = retirement to the official winner, walkover void', async () => {
  const ret = tComp('177001', 'Carlos Alcaraz', 'Alexander Zverev', TEN_KO, { winner: 'Alexander Zverev', note: 'Zverev bt Alcaraz 4-6 3-0 ret.' });
  const wo = tComp('177001', 'Carlos Alcaraz', 'Alexander Zverev', TEN_KO, { winner: 'Carlos Alcaraz', note: 'Alcaraz w/o' });
  const nopm = { liveScore: async () => [], ...pm([], { search: {} }) };
  assert.deepEqual(await legFinal(tenLeg(), { sport: async () => tBoard([ret]), ...nopm }), { ft: { h: 0, a: 1 }, src: 'ESPN' }, 'Polymarket rule: winner');
  assert.deepEqual(await legFinal(tenLeg({ src: 'DraftKings', basis: 'DraftKings' }), { sport: async () => tBoard([ret]), ...nopm }), { void: true, src: 'ESPN' }, 'other books: void');
  assert.deepEqual(await legFinal(tenLeg(), { sport: async () => tBoard([wo]), ...nopm }), { void: true, src: 'ESPN' }, 'walkover: last fair price');
  // Polymarket's own resolution, when there is one, is the market's verdict
  assert.deepEqual(await legFinal(tenLeg(), { sport: async () => tBoard([wo]), liveScore: async () => [], ...pm() }), { ft: { h: 1, a: 0 }, src: 'Polymarket' });
  // LiveScore statuses: Ret. (winner Ewt), W.O., Canc.
  const lsT = (eps, ewt) => [{ Esd: 20261230170000, Eps: eps, Ewt: ewt, Tr1: '1', Tr2: '0', T1: [{ Nm: 'Carlos Alcaraz' }], T2: [{ Nm: 'Alexander Zverev' }] }];
  const lsTime = (await import('../docs/js/combo-lib.js')).lsTime;
  assert.deepEqual(S.lsOther(lsT('Ret.', 1), tenLeg(), lsTime, 36 * H), { ret: true, ft: { h: 1, a: 0 }, src: 'LiveScore' });
  assert.deepEqual(S.lsOther(lsT('W.O.', 1), tenLeg(), lsTime, 36 * H), { walkover: true, src: 'LiveScore' });
  assert.deepEqual(S.lsOther(lsT('Canc.'), tenLeg(), lsTime, 36 * H), { cancelled: true, src: 'LiveScore' });
});

/* ---------- 7-day re-check + locks ---------- */

test('recheckVoids corrects void NBA and tennis legs of the last 7 days; picks, odds and order stay locked', async () => {
  const d0 = { date: '2026-12-29', tiers: [
    { id: 'hard', name: 'Hard', legs: [tenLeg({ result: 'void' }), { matchId: '1', key: '1X2:H', odds: 1.5, kickoff: NBA_KO, result: 'won', score: '1-0' }], result: 'won' },
    { id: 'wild', name: 'Extreme', legs: [nbaLeg({ result: 'void' }), { matchId: '2', key: 'OU:2.5:O', odds: 1.9, kickoff: NBA_KO, result: 'won', score: '2-1' }], result: 'won' },
  ] };
  const src = { sportSummary: async () => POSTPONED, sport: async () => tBoard([T_CANCEL]), summary: async () => null,
    liveScore: ls({ [`basketball|${ymd(NBA_KO)}`]: FX.liveScoreNba20261229, [`tennis|${ymd(TEN_KO)}`]: FX.liveScoreTennis20261230 }), ...pm([], { search: {} }) };
  const r = await recheckVoids(d0, src, NBA_KO + 3 * D);
  assert.equal(r.tiers[0].legs[0].result, 'won');
  assert.equal(r.tiers[1].legs[0].result, 'won');
  assert.equal(r.tiers[1].legs[0].score, '134-120');
  assert.equal(r.tiers[0].legs[1].result, 'won', 'other legs untouched');
  assertResultsOnly(d0, r, { allowVoidFix: true });
  assert.throws(() => assertResultsOnly(d0, { ...r, tiers: r.tiers.map((t) => ({ ...t, legs: t.legs.map((l) => ({ ...l, odds: l.odds + 0.1 })) })) }, { allowVoidFix: true }));
  assert.equal(await recheckVoids(d0, src, TEN_KO + 7 * D + 1), d0, 'older than 7 days: left alone');
  // a walkover stays void (the market's rule), so nothing changes
  const wo = tComp('177001', 'Carlos Alcaraz', 'Alexander Zverev', TEN_KO, { winner: 'Carlos Alcaraz', note: 'w/o' });
  const d1 = { date: '2026-12-30', tiers: [{ id: 'hard', legs: [tenLeg({ result: 'void' })], result: 'void' }] };
  assert.equal(await recheckVoids(d1, { sport: async () => tBoard([wo]), liveScore: async () => [], ...pm([], { search: {} }) }, TEN_KO + D), d1);
});

test('gradeAll with recheck rewrites only the corrected NBA leg of a live day file (results only)', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kr-v20-'));
  const d0 = { date: '2026-12-29', tiers: [{ id: 'wild', name: 'Extreme', legs: [nbaLeg({ result: 'void' }), { matchId: '2', key: 'OU:2.5:O', odds: 1.9, kickoff: NBA_KO, result: 'lost', score: '1-0' }], result: 'lost' }] };
  await writeFile(join(dir, '2026-12-29.json'), JSON.stringify(d0));
  const src = { sportSummary: async () => POSTPONED, sport: async () => [], summary: async () => null, liveScore: async () => [], ...pm() };
  const { changed } = await gradeAll({ dir, src, now: NBA_KO + 2 * D, log: () => {}, recheck: true });
  assert.equal(changed, 1);
  const after = JSON.parse(await readFile(join(dir, '2026-12-29.json'), 'utf8'));
  assert.equal(after.tiers[0].legs[0].result, 'won');
  assert.equal(after.tiers[0].result, 'lost');
  assertResultsOnly(d0, after, { allowVoidFix: true });
  const again = await gradeAll({ dir, src, now: NBA_KO + 2 * D, log: () => {}, recheck: true });
  assert.equal(again.changed, 0, 'idempotent');
});

test('NBA still in play on ESPN: the same teams final a day earlier (LiveScore / Polymarket) is another game, not this one', async () => {
  const live = { header: { competitions: nbaComp('401810001', 'Boston Celtics', 'Cleveland Cavaliers', NBA_KO + D, 'STATUS_IN_PROGRESS', false).competitions } };
  const src = { sportSummary: async () => live, sport: async () => [], liveScore: ls({ [`basketball|${ymd(NBA_KO)}`]: FX.liveScoreNba20261229 }), ...pm() };
  assert.equal(await legFinal(nbaLeg({ kickoff: NBA_KO + D }), src), null);
  assert.equal((await gradeDay(day([nbaLeg({ kickoff: NBA_KO + D })]), src, NBA_KO + D + 5 * H)).tiers[0].legs[0].result, 'pending');
  // the same day's game is still found near its start
  assert.deepEqual(await legFinal(nbaLeg(), { ...src, sportSummary: async () => ({ header: { competitions: nbaComp('401810001', 'Boston Celtics', 'Cleveland Cavaliers', NBA_KO, 'STATUS_IN_PROGRESS', false).competitions } }) }), { ft: { h: 134, a: 120 }, src: 'LiveScore' });
});
