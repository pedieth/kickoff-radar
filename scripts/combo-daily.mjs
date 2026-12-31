// Daily Combo job, run by .github/workflows/combo.yml (09:30 UTC = 13:00 Iran time, with early/backup runs).
//   1. grades every published day that still has pending legs, from ESPN final scores
//   2. publishes the current combo day's combo once (never overwritten), if it is missing
//   3. rewrites docs/data/combos/index.json (every day's summary + hit rates) when it changed
// Grading right after full time is scripts/combo-grade.mjs (.github/workflows/grade.yml, every 30 min).
// Run locally: node scripts/combo-daily.mjs [--dir docs/data/combos]
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gatherCombo } from '../docs/js/combo-data.js';
import { serverSources, fetchWeather, bbsAbsences } from '../docs/js/combo-sources.js';
import { comboDay, applyGrades, tierResult, trackRecord, finalScore, dayLabel, loadLearned, isLive, lsFinal, slimPmRes, pmLegResult } from '../docs/js/combo-lib.js';
import { nbaFinal, tennisFinal } from '../docs/js/combo-sports.js';

// a match is worth checking this long after kickoff (90' + half-time + stoppage); an unfinished one just stays
// pending and is checked again next run. Graded by .github/workflows/grade.yml every 30 min + its watcher.
export const FINISH_MS = 135 * 60e3;
const GIVE_UP_MS = 4 * 86400e3;        // a match with no result four days after kickoff is void (postponed)
const ID_RE = /^\d{4}-\d{2}-\d{2}\.json$/;

const readJson = async (f) => JSON.parse(await readFile(f, 'utf8'));
const writeJson = (f, d) => writeFile(f, `${JSON.stringify(d, null, 1)}\n`);

const ymd = (ms) => new Date(ms).toISOString().slice(0, 10).replace(/-/g, '');

/** Final score of a leg's event: football from the soccer summary, NBA from its summary (overtime counts),
 *  tennis from the scoreboard of its day and the next (retirement or walkover = void).
 *  v18 football order, fastest reliable source first: ESPN summary (not for Polymarket-only fixtures), then LiveScore's
 *  free results feed, then Polymarket's own final resolution of the match's markets ({results: {key: result}} for the
 *  `keys` asked; only markets that are finally resolved; a market resolved to a fair price = void). */
export async function legFinal(leg, src, keys = leg ? [leg.key] : []) {
  if (leg?.sport === 'basketball') return src.sportSummary ? nbaFinal(await src.sportSummary(leg.path || 'basketball/nba', leg.espnId)) : null;
  if (leg?.sport === 'tennis') {
    if (!src.sport) return null;
    const ev = await src.sport(leg.path || 'tennis/atp', [ymd(leg.kickoff), ymd(leg.kickoff + 86400e3)]);
    return tennisFinal(ev, leg.espnId);
  }
  let err = null;
  const tryIt = async (fn) => { try { return await fn(); } catch (e) { err = e; return null; } };
  let s = null;
  if (leg?.source !== 'polymarket') s = await tryIt(async () => finalScore(await src.summary(String(leg?.matchId))));
  if (!s && src.liveScore && Number.isFinite(leg?.kickoff)) s = await tryIt(async () => lsFinal(await src.liveScore('soccer', ymd(leg.kickoff)), leg.home, leg.away, leg.kickoff));
  if (!s && src.pmEvent && leg?.pmEvents?.length) s = await tryIt(() => pmFinal(leg, src, keys));
  if (!s && err && leg?.source !== 'polymarket' && !src.liveScore && !src.pmEvent) throw err; // nothing else to try
  return s;
}

/** Polymarket fallback: per-key results from the final resolution of the match's markets, or null if none is final. */
export async function pmFinal(leg, src, keys) {
  const evs = await Promise.all(leg.pmEvents.map((id) => src.pmEvent(id)));
  const markets = evs.flatMap((e) => e?.markets || []).map(slimPmRes);
  const results = {};
  for (const k of keys) { const r = pmLegResult(k, markets, leg.home, leg.away); if (r) results[k] = r; }
  return Object.keys(results).length ? { results, src: 'Polymarket' } : null;
}

/** Grade one day's pending legs. Returns the updated day (same object if nothing changed). */
export async function gradeDay(day, src, now) {
  const due = new Map(); // matchId -> pending keys
  for (const t of day.tiers) for (const l of t.legs) {
    if ((!l.result || l.result === 'pending') && now - l.kickoff >= FINISH_MS) {
      const id = String(l.matchId);
      if (!due.has(id)) due.set(id, new Set());
      due.get(id).add(l.key);
    }
  }
  if (!due.size) return day;
  const scores = new Map();
  for (const [id, keys] of due) {
    let s = null;
    const leg = day.tiers.flatMap((t) => t.legs).find((l) => String(l.matchId) === id);
    try { s = await legFinal(leg, src, [...keys]); } catch { /* try again next run */ }
    const ko = leg?.kickoff;
    if (!s && now - ko >= GIVE_UP_MS) s = { void: true };
    // partly resolved on Polymarket after four days: the markets still open are void
    if (s?.results && now - ko >= GIVE_UP_MS) for (const k of keys) s.results[k] ||= 'void';
    if (s) scores.set(id, s);
  }
  return scores.size ? applyGrades(day, scores) : day;
}

/** Throws unless `after` differs from `before` only in leg results/scores and the tier results they imply:
 *  grading must never change a published pick, its odds, its order or the set of tiers and legs. */
export function assertResultsOnly(before, after) {
  const strip = (d) => JSON.stringify({ ...d, tiers: d.tiers.map(({ result, ...t }) => ({ ...t, legs: t.legs.map(({ result: r, score, ht, ...l }) => l) })) });
  if (strip(before) !== strip(after)) throw new Error(`grading would change published picks of ${before.date}`);
  for (const t of before.tiers) for (const l of t.legs) {
    if (l.result && l.result !== 'pending') {
      const a = after.tiers.find((x) => x.id === t.id)?.legs.find((x) => String(x.matchId) === String(l.matchId) && x.key === l.key);
      if (a?.result !== l.result) throw new Error(`grading would change a settled leg of ${before.date}`);
    }
  }
}

/** Grade every live day that still has pending legs and rewrite the files that changed.
 *  Returns { days, changed } (days in file order, graded). */
export async function gradeAll({ dir, src, now = Date.now(), log = console.log }) {
  const names = (await readdir(dir)).filter((f) => ID_RE.test(f) && isLive(f.slice(0, 10))).sort();
  const days = [];
  let changed = 0;
  for (const f of names) {
    let d = await readJson(join(dir, f));
    const g = await gradeDay(d, src, now);
    if (g !== d && JSON.stringify(g) !== JSON.stringify(d)) {
      assertResultsOnly(d, g);
      await writeJson(join(dir, f), g); log(`graded ${d.date}`); d = g; changed++;
    }
    days.push(d);
  }
  return { days, changed };
}

/** Write index.json only when something in it other than updatedAt changed, so runs that settle nothing make
 *  no commit (the 30-minute grader would otherwise commit every run). Returns the index on disk. */
export async function writeIndex(dir, days, now) {
  const file = join(dir, 'index.json');
  const index = buildIndex(days, now);
  let old = null;
  try { old = await readJson(file); } catch { /* first run */ }
  if (old && JSON.stringify({ ...old, updatedAt: 0 }) === JSON.stringify({ ...index, updatedAt: 0 })) return old;
  await writeJson(file, index);
  return index;
}

/** A freshly built combo as a published day: every leg pending. */
export function asPublished(combo) {
  const tiers = combo.tiers.map((t) => {
    const legs = t.legs.map((l) => ({ ...l, result: 'pending' })).sort((a, b) => (a.kickoff || 0) - (b.kickoff || 0)); // by kick-off time
    return { ...t, legs, result: tierResult(legs) };
  });
  return { ...combo, label: dayLabel(combo.date), tiers };
}

/** index.json: newest day first, with each tier's outcome, and hit rates over all days and the last 30. */
export function buildIndex(days, now) {
  const sorted = days.filter((d) => isLive(d?.date)).sort((a, b) => (a.date < b.date ? 1 : -1));
  const cut = new Date(now - 30 * 86400e3).toISOString().slice(0, 10);
  return {
    v: 1,
    updatedAt: now,
    record: { last30: trackRecord(sorted.filter((d) => d.date >= cut)), all: trackRecord(sorted) },
    days: sorted.map((d) => ({
      date: d.date, label: d.label || dayLabel(d.date), publishedAt: d.publishedAt,
      tiers: d.tiers.map((t) => ({
        id: t.id, name: t.name, total: t.total, legs: t.legs.length,
        won: t.legs.filter((l) => l.result === 'won').length,
        lost: t.legs.filter((l) => l.result === 'lost').length,
        result: t.result || tierResult(t.legs),
      })),
    })),
  };
}

/** docs/data/learned.json, validated. Missing, unreadable or invalid -> null (the combo then uses no adjustment). */
export async function readLearned(file) {
  try { return loadLearned(JSON.parse(await readFile(file, 'utf8'))); } catch { return null; }
}

export async function runDaily({ now = Date.now(), publishNow = now, dir, src, learned = null, log = console.log, tiers } = {}) {
  await mkdir(dir, { recursive: true });
  // days before FIRST_DAY (the retired trial) are never graded, listed or republished, even if a file turns up
  const { days } = await gradeAll({ dir, src, now, log });
  // publishNow may be the coming 09:30 UTC start (early run): the file then lands before 13:00 Tehran and the
  // site reveals it exactly at the start, since every reader gates on comboDay(Date.now())
  const cd = comboDay(publishNow);
  if (!isLive(cd.id)) log(`${cd.id} is before Day 1, not published`);
  else if (!days.some((d) => d.date === cd.id)) {
    const day = asPublished(await gatherCombo(src, { now: publishNow, learned, ...(tiers ? { tiers } : {}) }));
    await writeJson(join(dir, `${cd.id}.json`), day);
    days.push(day);
    log(`published ${cd.id}: ${day.tiers.map((t) => `${t.name} ${t.legs.length}${t.quality ? ` (quality step ${t.quality})` : ''}${t.short ? ' SHORT' : ''}`).join(', ')}`);
  } else log(`${cd.id} already published`);
  return writeIndex(dir, days, now);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf('--dir');
  const dir = i > 0 ? process.argv[i + 1] : fileURLToPath(new URL('../docs/data/combos', import.meta.url));
  const learned = await readLearned(fileURLToPath(new URL('../docs/data/learned.json', import.meta.url)));
  console.log(learned?.adj.size ? `learned adjustment v${learned.version} (${learned.date}), ${learned.adj.size} cells` : 'no learned adjustment');
  // BigBallsData absences (info-only, needs the BBS_API_KEY secret); without a key nothing changes
  const key = process.env.BBS_API_KEY || '';
  console.log(key ? 'absences: BigBallsData (log-only)' : 'absences: no BBS_API_KEY, skipped');
  // AHEAD_MIN: an early run within that many minutes before today's 09:30 UTC start prepares today's combo now
  const ahead = Number(process.env.AHEAD_MIN || 0);
  const realNow = Date.now();
  const nextStart = comboDay(realNow).start + 86400e3;
  const publishNow = ahead > 0 && nextStart - realNow <= ahead * 60e3 ? nextStart : realNow;
  if (publishNow !== realNow) console.log(`early run: preparing ${comboDay(publishNow).id} ahead of ${new Date(nextStart).toISOString()}`);
  const idx = await runDaily({ dir, learned, publishNow, src: serverSources({ weather: fetchWeather, sports: true, absences: key ? bbsAbsences(key) : null }) });
  const r = idx.record.all;
  console.log(`record: ${r.legsWon}/${r.legs} legs, ${r.combosWon}/${r.combos} combos`);
}
