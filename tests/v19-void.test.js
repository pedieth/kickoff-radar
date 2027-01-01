// v19 regression (2026-12-31): the 30 Dec 2026 Medium leg "Tijuana v Juarez, both teams to score: yes" was graded void
// because ESPN's event said STATUS_CANCELED, and legFinal stopped at the first source with an answer. The match was
// played (2-2, Estadio Caliente, three 45-minute periods); Polymarket resolved BTTS yes. A cancelled status is now only
// a status: every source is cross-checked (rescheduled kick-off: same teams, same or adjacent day, any time), any final
// score wins, and a leg is void only when nothing has a final 36 hours after the listed kick-off. All offline.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdtemp } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import * as L from '../docs/js/combo-lib.js';
import { legFinal, gradeDay, gradeAll, recheckVoids, assertResultsOnly, pmEventIds, CANCEL_WAIT_MS } from '../scripts/combo-daily.mjs';

const H = 3600e3;
const KO = Date.UTC(2026, 11, 30, 18, 0);                // listed kick-off of Tijuana v FC Juarez
const PM = JSON.parse(await readFile(new URL('./fixtures/pm-tijuana-juarez-2026-12-30.json', import.meta.url), 'utf8'));
const GRADED_V18 = new URL('./fixtures/combo-2026-12-30-graded-v18.json', import.meta.url);
const LIVE_1230 = new URL('../docs/data/combos/2026-12-30.json', import.meta.url);

const leg = (extra = {}) => ({ matchId: '401945608', league: 'Club Friendly', home: 'Tijuana', away: 'FC Juárez', kickoff: KO, key: 'BTTS:Y', odds: 1.8, result: 'pending', ...extra });
const comp = (name, completed, hs, as, lines = []) => ({ status: { type: { name, completed, detail: completed ? 'FT' : name } },
  competitors: [{ homeAway: 'home', score: String(hs), linescores: lines.map((p) => ({ displayValue: String(p[0]) })), team: { displayName: 'Tijuana' } },
    { homeAway: 'away', score: String(as), linescores: lines.map((p) => ({ displayValue: String(p[1]) })), team: { displayName: 'FC Juárez' } }] });
const summary = (c) => ({ header: { competitions: [c] } });
const CANCELED = summary(comp('STATUS_CANCELED', false, 0, 0));
const lsEv = (h, a, t, eps, tr = [], trh = []) => {
  const d = new Date(t);
  const p = (n) => String(n).padStart(2, '0');
  return { Esd: `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}00`, Eps: eps,
    T1: [{ Nm: h }], T2: [{ Nm: a }], Tr1: tr[0] ?? '', Tr2: tr[1] ?? '', Trh1: trh[0] ?? '', Trh2: trh[1] ?? '', stage: 'Club Friendlies' };
};
const pmSrc = (calls = []) => ({
  pmSearch: async (q) => { calls.push(`search:${q}`); return PM.search; },
  pmEventsBySlug: async (slug) => { calls.push(`slug:${slug}`); return slug === 'clf-ctj-fcj-2026-12-30-more-markets' ? [{ id: '1609017' }] : []; },
  pmEvent: async (id) => { calls.push(`pm:${id}`); return PM.events[id] || { markets: [] }; },
});

test('ESPN canceled + Polymarket resolved: the real 30 Dec case is won 2-2 (event found by search, score from the team totals)', async () => {
  const calls = [];
  const src = { summary: async () => CANCELED, liveScore: async () => [], scoreboard: async () => [], ...pmSrc(calls) };
  const s = await legFinal(leg(), src, ['BTTS:Y']);
  assert.deepEqual(s, { results: { 'BTTS:Y': 'won' }, ft: { h: 2, a: 2 }, ht: null, src: 'Polymarket' });
  assert.ok(calls.includes('pm:1608935') && calls.includes('pm:1609017'), 'main event and its More Markets');
  assert.ok(!calls.includes('pm:1092758'), 'the October league meeting is not this match');
  const g = await gradeDay({ date: '2026-12-30', tiers: [{ id: 'value', legs: [leg()], result: 'pending' }] }, src, KO + 9 * H);
  assert.equal(g.tiers[0].legs[0].result, 'won');
  assert.equal(g.tiers[0].legs[0].score, '2-2');
});

test('pmEventIds: a leg published before v18 (no pmEvents) finds its events by team names and date', async () => {
  assert.deepEqual(await pmEventIds(leg(), pmSrc()), ['1608935', '1609017']);
  assert.deepEqual(await pmEventIds(leg({ pmEvents: ['x'] }), pmSrc()), ['x'], 'own ids first');
  assert.deepEqual(await pmEventIds(leg({ kickoff: KO + 5 * 86400e3 }), pmSrc()), [], 'another day is another match');
});

test('rescheduled kick-off: ESPN canceled, the match is final under another ESPN event or on LiveScore the next morning', async () => {
  // another ESPN event id for the same teams, kick-off 10 hours later (adjacent UTC day)
  const moved = { id: '999', date: new Date(KO + 10 * H).toISOString(), competitions: [comp('STATUS_FULL_TIME', true, 2, 2, [[1, 0], [1, 2]])] };
  const espn = { summary: async () => CANCELED, scoreboard: async () => [moved, { id: '401945608', date: new Date(KO).toISOString(), competitions: [comp('STATUS_CANCELED', false, 0, 0)] }] };
  assert.deepEqual(await legFinal(leg(), espn), { ft: { h: 2, a: 2 }, ht: { h: 1, a: 0 }, src: 'ESPN' });
  // ESPN lists the sides the other way round: scores swapped back
  const swapped = { ...moved, competitions: [{ ...comp('STATUS_FULL_TIME', true, 3, 1, [[0, 1], [3, 0]]), competitors: [
    { homeAway: 'home', score: '3', linescores: [{ displayValue: '0' }, { displayValue: '3' }], team: { displayName: 'FC Juárez' } },
    { homeAway: 'away', score: '1', linescores: [{ displayValue: '1' }, { displayValue: '0' }], team: { displayName: 'Tijuana' } }] }] };
  assert.deepEqual((await legFinal(leg(), { summary: async () => CANCELED, scoreboard: async () => [swapped] })).ft, { h: 1, a: 3 });
  // LiveScore: cancelled at the listed time, played at 05:00 UTC the next day
  const ls = { summary: async () => CANCELED, liveScore: async (sport, d) => (d === '20261231' ? [lsEv('Club Tijuana', 'FC Juarez', KO + 11 * H, 'FT', ['2', '2'], ['1', '1'])] : d === '20261230' ? [lsEv('Club Tijuana', 'FC Juarez', KO, 'Canc.')] : []) };
  assert.deepEqual(await legFinal(leg(), ls), { ft: { h: 2, a: 2 }, ht: { h: 1, a: 1 }, src: 'LiveScore' });
  // the same day listed twice (cancelled entry and the played one): the final score wins
  assert.deepEqual(L.lsFinal([lsEv('Tijuana', 'FC Juarez', KO, 'Canc.'), lsEv('Tijuana', 'FC Juarez', KO + 30 * 60e3, 'FT', ['2', '2'])], 'Tijuana', 'FC Juárez', KO).ft, { h: 2, a: 2 });
  // the wide window never takes other teams or a match three days away
  assert.equal(L.lsFinal([lsEv('Club America', 'Santos', KO + 2 * H, 'FT', ['1', '0'])], 'Tijuana', 'FC Juárez', KO, { gapMs: 36 * H }), null);
  assert.equal(L.lsFinal([lsEv('Tijuana', 'FC Juarez', KO + 72 * H, 'FT', ['1', '0'])], 'Tijuana', 'FC Juárez', KO, { gapMs: 36 * H }), null);
});

test('a cancelled status with no final anywhere stays pending, is retried, and is void only 36 hours after kick-off', async () => {
  assert.equal(CANCEL_WAIT_MS, 36 * H);
  const calls = [];
  const src = { summary: async () => { calls.push('espn'); return CANCELED; }, liveScore: async () => [lsEv('Tijuana', 'FC Juarez', KO, 'Canc.')], scoreboard: async () => [], pmSearch: async () => [], pmEvent: async () => ({ markets: [] }) };
  const day = { date: '2026-12-30', tiers: [{ id: 'value', legs: [leg(), { ...leg(), matchId: '2', home: 'Kilmarnock', away: 'Falkirk', key: 'DC:X2', result: 'lost', score: '2-1' }], result: 'lost' }] };
  assert.deepEqual(await legFinal(leg(), src), { cancelled: true, src: 'ESPN', reason: 'cancelled', srcs: ['ESPN', 'LiveScore'], postponedBy: [] });
  for (const t of [3 * H, 9 * H, 24 * H, 35 * H]) assert.equal((await gradeDay(day, src, KO + t)).tiers[0].legs[0].result, 'pending', `still pending ${t / H}h after kick-off`);
  const late = await gradeDay(day, src, KO + 36 * H);
  assertResultsOnly(day, late);
  assert.equal(late.tiers[0].legs[0].result, 'void');
  assert.equal(late.tiers[0].result, 'lost', 'tier result follows its legs');
  assert.ok(calls.length >= 5, 'every run asks again');
  // no source answers at all: the four-day limit still applies
  const none = { summary: async () => ({ header: { competitions: [{ status: { type: { completed: false } } }] } }) };
  assert.equal((await gradeDay(day, none, KO + 3 * 86400e3)).tiers[0].legs[0].result, 'pending');
  assert.equal((await gradeDay(day, none, KO + 4 * 86400e3)).tiers[0].legs[0].result, 'void');
});

test('three-period friendly: full time is the total, no half-time is invented, 1st-half legs are not graded from a period', () => {
  const s = L.finalScore(summary(comp('STATUS_FULL_TIME', true, 2, 2, [[1, 0], [0, 1], [1, 1]])));
  assert.deepEqual(s, { ft: { h: 2, a: 2 }, ht: null });
  assert.equal(L.gradeLeg('BTTS:Y', s.ft, s.ht), 'won');
  assert.equal(L.gradeLeg('OU:3.5:O', s.ft, s.ht), 'won');
  assert.equal(L.gradeLeg('H1OU:0.5:O', s.ft, s.ht), null, 'unknown, not a guess');
  assert.deepEqual(L.finalScore(summary(comp('STATUS_FULL_TIME', true, 1, 0, [[0, 0], [1, 0]]))).ht, { h: 0, a: 0 }, 'two halves as before');
});

test('pmScore: pinned only when both team-total ladders agree with the match total', () => {
  const slim = Object.values(PM.events).flatMap((e) => e.markets).map(L.slimPmRes);
  assert.deepEqual(L.pmScore(slim, 'Tijuana', 'FC Juárez'), { h: 2, a: 2 });
  assert.deepEqual(L.pmScore(slim, 'FC Juárez', 'Tijuana'), { h: 2, a: 2 });
  assert.equal(L.pmScore(slim.filter((m) => !/Juarez O\/U [12]\.5/.test(m.title)), 'Tijuana', 'FC Juárez'), null, 'a gap in the ladder');
  const bad = slim.map((m) => (m.type === 'totals' && m.line === 3.5 ? { ...m, res: 'no' } : m));
  assert.equal(L.pmScore(bad, 'Tijuana', 'FC Juárez'), null, 'ladders disagree');
});

test('re-check of void legs: the 30 Dec file graded by v18 is corrected to won 2-2, Medium stays lost, nothing else moves', async () => {
  const before = JSON.parse(await readFile(GRADED_V18, 'utf8'));
  const src = { summary: async (id) => (id === '401945608' ? CANCELED : null), liveScore: async () => [], scoreboard: async () => [], ...pmSrc() };
  const after = await recheckVoids(before, src, KO + 15 * H);
  assertResultsOnly(before, after, { allowVoidFix: true });
  assert.throws(() => assertResultsOnly(before, after), /settled/, 'normal grading still never touches a settled leg');
  const medium = after.tiers.find((t) => t.id === 'value');
  assert.deepEqual(medium.legs.map((l) => [l.home, l.result, l.score]), [['Kilmarnock', 'lost', '2-1'], ['Tijuana', 'won', '2-2']]);
  assert.equal(medium.result, 'lost');
  assert.deepEqual(after.tiers.map((t) => t.result), before.tiers.map((t) => t.result));
  // a won / lost leg never changes, even with allowVoidFix
  const t = structuredClone(after); t.tiers[0].legs[0].result = 'lost';
  assert.throws(() => assertResultsOnly(after, t, { allowVoidFix: true }), /settled/);
  // extra time (void by rule) stays void; a void leg older than the window is left alone by the daily job
  const et = { summary: async () => summary({ ...comp('STATUS_FINAL_AET', true, 2, 1), status: { type: { name: 'STATUS_FINAL_AET', completed: true, detail: 'AET' } } }) };
  assert.equal(await recheckVoids(before, et, KO + 15 * H), before);
  assert.equal(await recheckVoids(before, src, KO + 8 * 86400e3), before);
  // gradeAll with recheck writes the correction
  const dir = await mkdtemp(join(tmpdir(), 'kr-v19-'));
  await writeFile(join(dir, '2026-12-30.json'), JSON.stringify(before));
  const { changed, days } = await gradeAll({ dir, src, now: KO + 15 * H, log: () => {}, recheck: true });
  assert.equal(changed, 1);
  assert.equal(days[0].tiers[1].legs[1].result, 'won');
});

test('published 30 Dec 2026 file: Tijuana v Juarez is won 2-2, picks and odds as published, the record counts it', async () => {
  const before = JSON.parse(await readFile(GRADED_V18, 'utf8'));
  const live = JSON.parse(await readFile(LIVE_1230, 'utf8'));
  assertResultsOnly(before, live, { allowVoidFix: true });
  const l = live.tiers.find((t) => t.id === 'value').legs.find((x) => x.matchId === '401945608');
  assert.deepEqual([l.result, l.score, l.pick, l.odds], ['won', '2-2', 'Both teams to score: yes', 1.8]);
  assert.deepEqual(live.tiers.map((t) => t.result), ['lost', 'lost', 'lost', 'lost']);
  assert.ok(!live.tiers.some((t) => t.legs.some((x) => x.result === 'void')), 'no void leg left on 30 Dec');
});
