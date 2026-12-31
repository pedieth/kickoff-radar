// Grading soon after full time (regression: the 30 Dec 2026 combo stayed "Awaiting" until the next afternoon
// because grading only ran in a few daily GitHub schedule slots that GitHub delayed or dropped). All offline.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdtemp, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { gradeAll, writeIndex, assertResultsOnly, FINISH_MS, runDaily } from '../scripts/combo-daily.mjs';
import { watchWait, shouldRun, POLL_MS, STALE_MS } from '../scripts/combo-grade.mjs';
import { rebuildIndex } from '../scripts/combo-index.mjs';

const FIX = new URL('./fixtures/combo-2026-12-30-pending.json', import.meta.url);
const pending = async () => JSON.parse(await readFile(FIX, 'utf8'));
const KO_1945 = Date.UTC(2026, 11, 30, 19, 45);
const H = 3600e3, MIN = 60e3;

// ESPN finals of 30 Dec 2026 (site.api.espn.com summary, checked 31 Dec): ft [home, away], ht [home, away]
const FINALS = {
  401879188: { ft: [2, 0], ht: [1, 0] },            // Manchester United v Sunderland
  401878291: { ft: [0, 0], ht: [0, 0] },            // St Johnstone v Heart of Midlothian
  401878293: { ft: [2, 1], ht: [2, 0] },            // Kilmarnock v Falkirk
  401878296: { ft: [1, 1], ht: [1, 1] },            // Aberdeen v Motherwell
  401878295: { ft: [1, 2], ht: [1, 1] },            // Dundee United v Celtic
  401945608: { canceled: true },                    // Tijuana v FC Juarez: ESPN says canceled (it was played, 2-2: v19)
};
const summaryOf = (id, finished = true) => {
  const f = FINALS[id];
  if (!f) return null;
  const type = f.canceled ? { name: 'STATUS_CANCELED', completed: false }
    : finished ? { name: 'STATUS_FULL_TIME', completed: true, detail: 'FT' } : { name: 'STATUS_SECOND_HALF', completed: false };
  const side = (h, i) => ({ homeAway: h, score: String(f.ft?.[i] ?? 0), linescores: f.ht ? [{ displayValue: String(f.ht[i]) }] : [] });
  return { header: { competitions: [{ status: { type }, competitors: [side('home', 0), side('away', 1)] }] } };
};
const src = (finished = true, calls = []) => ({ summary: async (id) => { calls.push(id); return summaryOf(id, finished); } });

async function dirWith(day) {
  const dir = await mkdtemp(join(tmpdir(), 'kr-grade-'));
  await writeFile(join(dir, `${day.date}.json`), JSON.stringify(day));
  return dir;
}

test('30 Dec 2026 combo: every leg is settled by the first grading run 2h15 after the 19:45 UTC kickoffs', async () => {
  const before = await pending();
  const dir = await dirWith(before);
  const { days, changed } = await gradeAll({ dir, src: src(), now: KO_1945 + 135 * MIN, log: () => {} });
  assert.equal(changed, 1);
  const d = days[0];
  const got = Object.fromEntries(d.tiers.map((t) => [t.name, [t.result, ...t.legs.map((l) => `${l.home}|${l.key}|${l.result}|${l.score || ''}`)]]));
  assert.deepEqual(got, {
    Double: ['lost', 'Manchester United|H1OU:0.5:O|won|2-0', 'St Johnstone|OU:2.5:O|lost|0-0'],
    // v19: ESPN's 'canceled' alone is not a verdict; with no other source in this test the leg stays pending
    Medium: ['lost', 'Kilmarnock|DC:X2|lost|2-1', 'Tijuana|BTTS:Y|pending|'],
    Hard: ['lost', 'St Johnstone|H1OU:1.5:O|lost|0-0', 'Aberdeen|BTTS:N|lost|1-1'],
    Extreme: ['lost', 'Kilmarnock|BTTS:N|lost|2-1', 'Dundee United|OU:2.5:U|lost|1-2'],
  });
  assert.doesNotThrow(() => assertResultsOnly(before, d), 'picks, odds and order untouched');
  // the file on disk is the graded day, and the index reflects it
  assert.deepEqual(JSON.parse(await readFile(join(dir, '2026-12-30.json'), 'utf8')), d);
  const idx = await writeIndex(dir, days, KO_1945 + 3 * H);
  assert.deepEqual(idx.days[0].tiers.map((t) => t.result), ['lost', 'lost', 'lost', 'lost']);
});

test('no leg is checked before kickoff + 2h15, and an unfinished match stays pending for the next run', async () => {
  const before = await pending();
  const dir = await dirWith(before);
  const calls = [];
  const early = await gradeAll({ dir, src: src(true, calls), now: KO_1945 + 134 * MIN, log: () => {} });
  assert.deepEqual([...new Set(calls)].sort(), ['401879188', '401945608'], 'only the 18:00 and 19:30 kickoffs are checked, not the 19:45 ones');
  const legs0 = early.days[0].tiers.flatMap((t) => t.legs);
  assert.deepEqual(legs0.filter((l) => l.result !== 'pending').map((l) => [l.matchId, l.result]).sort(), [['401879188', 'won']]);
  const running = await gradeAll({ dir, src: src(false), now: KO_1945 + 140 * MIN, log: () => {} });
  const legs = running.days[0].tiers.flatMap((t) => t.legs);
  assert.ok(legs.filter((l) => !['401945608', '401879188'].includes(l.matchId)).every((l) => l.result === 'pending'), 'still playing = still pending');
  assert.equal(FINISH_MS, 135 * MIN);
});

test('watcher: a run that starts before full time sleeps until the first leg is due, then polls, then stops', async () => {
  const day = await pending();
  const horizon = 330 * MIN;
  // 19:30 UTC run (like the last run that fired on 30 Dec): wakes at 20:15 for the 18:00 friendly, and without it
  // at 21:45 for Man United v Sunderland (19:30 kickoff)
  assert.equal(watchWait([day], Date.UTC(2026, 11, 30, 19, 30), horizon), 45 * 60);
  const noFriendly = { ...day, tiers: day.tiers.map((t) => ({ ...t, legs: t.legs.filter((l) => l.matchId !== '401945608') })) };
  assert.equal(watchWait([noFriendly], Date.UTC(2026, 11, 30, 19, 30), horizon), 135 * 60);
  // due but no final score yet: poll every 10 minutes
  const unsettled = { ...day, tiers: day.tiers.map((t) => ({ ...t, legs: t.legs.map((l) => ({ ...l, kickoff: KO_1945 })) })) };
  assert.equal(watchWait([unsettled], KO_1945 + 140 * MIN, horizon), POLL_MS / 1000);
  // long overdue: left to the schedule; everything settled: stop
  assert.equal(watchWait([unsettled], KO_1945 + FINISH_MS + STALE_MS + MIN, horizon), 0);
  const settled = { ...day, tiers: day.tiers.map((t) => ({ ...t, legs: t.legs.map((l) => ({ ...l, result: 'won' })) })) };
  assert.equal(watchWait([settled], KO_1945, horizon), 0);
  // beyond the horizon: stop (a later scheduled run picks it up)
  assert.equal(watchWait([day], KO_1945 - 6 * H, horizon), 0);
});

test('scheduled check: runs for due/soon legs, hourly for long-overdue ones, never for settled days', async () => {
  const day = await pending();
  const horizon = 330 * MIN;
  assert.match(shouldRun([day], KO_1945 + 3 * H, horizon), /due now/);
  assert.match(shouldRun([day], KO_1945 - H, horizon), /due in/);
  const overdue = KO_1945 + FINISH_MS + STALE_MS + H;
  const at = (m) => overdue - (overdue % H) + m * MIN;
  assert.match(shouldRun([day], at(17), horizon), /hourly/);
  assert.equal(shouldRun([day], at(47), horizon), null);
  const settled = { ...day, tiers: day.tiers.map((t) => ({ ...t, legs: t.legs.map((l) => ({ ...l, result: 'lost' })) })) };
  assert.equal(shouldRun([settled], KO_1945 + 3 * H, horizon), null);
});

test('grading only writes results: a changed pick, odds or settled leg is refused', async () => {
  const before = await pending();
  const graded = (await gradeAll({ dir: await dirWith(before), src: src(), now: KO_1945 + 3 * H, log: () => {} })).days[0];
  const tamper = (fn) => { const c = structuredClone(graded); fn(c); return c; };
  assert.throws(() => assertResultsOnly(before, tamper((c) => { c.tiers[0].legs[0].pick = 'Over 2.5 goals'; })), /picks/);
  assert.throws(() => assertResultsOnly(before, tamper((c) => { c.tiers[1].legs[0].odds = 9; })), /picks/);
  assert.throws(() => assertResultsOnly(before, tamper((c) => { c.tiers[2].legs.pop(); })), /picks/);
  assert.throws(() => assertResultsOnly(graded, tamper((c) => { c.tiers[0].legs[0].result = 'lost'; })), /settled/);
  // and a settled day is never regraded
  const calls = [];
  const again = await gradeAll({ dir: await dirWith(graded), src: src(true, calls), now: KO_1945 + 9 * H, log: () => {} });
  assert.equal(again.changed, 0);
  assert.deepEqual(calls, ['401945608'], 'only the leg ESPN lists as canceled is asked again (still pending, v19)');
});

test('a run that settles nothing leaves index.json untouched (no commit every 30 minutes)', async () => {
  const day = await pending();
  const dir = await dirWith(day);
  await writeIndex(dir, [day], 1000);
  const a = await readFile(join(dir, 'index.json'), 'utf8');
  const m = (await stat(join(dir, 'index.json'))).mtimeMs;
  const idx = await writeIndex(dir, [day], 999999);
  assert.equal(await readFile(join(dir, 'index.json'), 'utf8'), a);
  assert.equal((await stat(join(dir, 'index.json'))).mtimeMs, m);
  assert.equal(idx.updatedAt, 1000);
  // the daily job (day already published) also makes no change
  await runDaily({ now: KO_1945 - 2 * H, publishNow: Date.UTC(2026, 11, 30, 12), dir, src: src(), log: () => {} });
  assert.equal(await readFile(join(dir, 'index.json'), 'utf8'), a);
  // the conflict fallback rebuilds the same index from the day files
  await rebuildIndex(dir, 5);
  assert.equal(await readFile(join(dir, 'index.json'), 'utf8'), a);
});

test('the grade workflow runs every hour of the day, watches, and the daily job no longer owns grading', async () => {
  const g = await readFile(new URL('../.github/workflows/grade.yml', import.meta.url), 'utf8');
  const crons = [...g.matchAll(/cron:\s*'([^']+)'/g)].map((m) => m[1].split(/\s+/));
  assert.ok(crons.length >= 1);
  for (const [min, hour, dom, mon, dow] of crons) {
    assert.deepEqual([hour, dom, mon, dow], ['*', '*', '*', '*'], 'every hour, every day');
    const mins = min.split(',').map(Number);
    assert.ok(mins.length >= 2 && mins.every((x) => x % 60 !== 0), 'at least twice an hour, off the top of the hour');
  }
  assert.match(g, /combo-grade\.mjs --check/);
  assert.match(g, /--wait-file/);
  assert.match(g, /git reset -q --hard origin\/main/, 'grades on top of the newest main');
  assert.match(g, /group: grade/);
  const c = await readFile(new URL('../.github/workflows/combo.yml', import.meta.url), 'utf8');
  assert.doesNotMatch(c, /cron: '0 3 \* \* \*'/);
  assert.match(c, /combo-index\.mjs/, 'index conflicts with the grader are rebuilt, not fatal');
});
