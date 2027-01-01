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
import { comboDay, applyGrades, tierResult, withSettled, trackRecord, finalScore, dayLabel, loadLearned, isLive, lsFinal, lsTime, slimPmRes, pmLegResult, pmScore, pmMatchEvents, gradeLeg } from '../docs/js/combo-lib.js';
import { teamSim } from '../docs/js/today-lib.js';
import { nbaFinal, tennisFinal, tennisComps, tennisRule, espnOtherMoved, lsOther, pmOtherEvents, pmOtherResult } from '../docs/js/combo-sports.js';

// a match is worth checking this long after kickoff (90' + half-time + stoppage); an unfinished one just stays
// pending and is checked again next run. Graded by .github/workflows/grade.yml every 30 min + its watcher.
export const FINISH_MS = 135 * 60e3;
const GIVE_UP_MS = 4 * 86400e3;        // a match with no result four days after kickoff is void (postponed)
// v19: a listing marked cancelled / postponed is void only once every source still has no final this long after the
// listed kick-off (a rescheduled match is played the same or the next day; Polymarket resolves within hours)
export const CANCEL_WAIT_MS = 36 * 3600e3;
// v23 (owner 2027-01-01, Colchester v Rotherham postponed and still "Awaiting"): a POSTPONEMENT listed by two
// independent sources (ESPN and LiveScore both say postponed) with no final anywhere, Polymarket included, is void as
// soon as the match is due (FINISH_MS). "Cancelled" / "abandoned" listings keep the v19 wait (Tijuana v Juarez was
// listed cancelled by both and was played, 2-2). The daily re-check (RECHECK_DAYS) still turns a void leg into its
// real result if a final turns up later.
export const CONFIRM_SOURCES = 2;
// a rescheduled match is looked for on the listed day and the days either side, at any time
export const MOVED_GAP_MS = 36 * 3600e3;
// v20 (NBA / tennis): while the leg's own ESPN event is still listed as scheduled or in play, other sources are matched
// only this close to the listed start (the same sides can meet again a day apart)
export const NEAR_GAP_MS = 6 * 3600e3;
// void legs of the last RECHECK_DAYS days are re-checked by the daily job (a final turning up later corrects them)
export const RECHECK_DAYS = 7;
const ID_RE = /^\d{4}-\d{2}-\d{2}\.json$/;

const readJson = async (f) => JSON.parse(await readFile(f, 'utf8'));
const writeJson = (f, d) => writeFile(f, `${JSON.stringify(d, null, 1)}\n`);

const ymd = (ms) => new Date(ms).toISOString().slice(0, 10).replace(/-/g, '');

/** Final score of a leg's event: football from the soccer summary, NBA from its summary (overtime counts),
 *  tennis from the scoreboard of its day and the next (retirement or walkover = void).
 *  Football (v18 order, v19 cross-check): ESPN summary (not for Polymarket-only fixtures), then LiveScore's free results
 *  feed, then Polymarket's own final resolution of the match's markets ({results: {key: result}} for the `keys` asked).
 *  Any final score wins over a "cancelled" status: when ESPN (or LiveScore) lists the match as cancelled / postponed,
 *  ESPN's scoreboard and LiveScore are searched for the same teams on the listed day and the days either side at any
 *  time (a rescheduled kick-off), and Polymarket is asked too (found by search when the leg carries no event ids).
 *  Returns {ft, ht} | {results} | {void} (extra time, or Polymarket resolved it to a fair price) | {cancelled}
 *  (a status only: gradeDay voids it after CANCEL_WAIT_MS when nothing has a final) | null (nothing yet). */
export async function legFinal(leg, src, keys = leg ? [leg.key] : []) {
  if (leg?.sport === 'basketball' || leg?.sport === 'tennis') return otherFinal(leg, src, keys);
  let err = null;
  const tryIt = async (fn) => { try { return await fn(); } catch (e) { err = e; return null; } };
  let cancelled = null;
  const note = (r) => {
    if (r?.cancelled) {
      if (!cancelled) cancelled = { ...r, srcs: [], postponedBy: [] };
      if (r.src && !cancelled.srcs.includes(r.src)) cancelled.srcs.push(r.src);
      if (r.src && r.reason === 'postponed' && !cancelled.postponedBy.includes(r.src)) cancelled.postponedBy.push(r.src);
    }
    return final(r) ? r : null;
  };
  const ko = leg?.kickoff;
  if (leg?.source !== 'polymarket') {
    const r = note(await tryIt(async () => finalScore(await src.summary(String(leg?.matchId)))));
    if (r) return r;
    // ESPN says cancelled: the match may have been played under another ESPN event (rescheduled kick-off)
    if (cancelled && src.scoreboard && Number.isFinite(ko)) {
      const m = await tryIt(() => espnMoved(leg, src));
      if (m) return m;
    }
  }
  if (src.liveScore && Number.isFinite(ko)) {
    const day = await tryIt(async () => lsFinal(await src.liveScore('soccer', ymd(ko)), leg.home, leg.away, ko));
    if (note(day)) return day;
    // nothing final near the listed time: same teams on the listed day or the days either side, any time
    const days = [ymd(ko - 86400e3), ymd(ko), ymd(ko + 86400e3)];
    const evs = (await Promise.all(days.map((d) => tryIt(() => src.liveScore('soccer', d))))).flatMap((x) => x || []);
    const wide = evs.length ? note(lsFinal(evs, leg.home, leg.away, ko, { gapMs: MOVED_GAP_MS })) : null;
    if (wide) return wide;
  }
  if (src.pmEvent) {
    const p = await tryIt(() => pmFinal(leg, src, keys));
    if (p) return p;
  }
  if (cancelled) return cancelled;
  if (err && leg?.source !== 'polymarket' && !src.liveScore && !src.pmEvent) throw err; // nothing else to try
  return null;
}

/** v20: NBA and tennis, with the v19 rule: an ESPN postponed / cancelled status is a status, never a verdict.
 *  Order: the leg's own ESPN event (NBA summary; tennis scoreboard of its day and the next), then the same sides under
 *  another ESPN event (listed day and the days either side, any time), LiveScore (basketball / tennis feed, same
 *  window), then Polymarket's resolution of the game's moneyline (the leg's event ids, else found by both names and
 *  the date). Any final wins. A retirement / walkover settles as the market defines (tennisRule; Polymarket's own
 *  resolution first when there is one); a Polymarket fair-price resolution is void. A cancelled listing alone returns
 *  {cancelled}: gradeDay voids it only when nothing has a final CANCEL_WAIT_MS after the listed start. */
export async function otherFinal(leg, src, keys = leg ? [leg.key] : []) {
  let err = null;
  const tryIt = async (fn) => { try { return await fn(); } catch (e) { err = e; return null; } };
  const tennis = leg.sport === 'tennis';
  const path = leg.path || (tennis ? 'tennis/atp' : 'basketball/nba');
  const ko = leg.kickoff;
  const done = (r) => r?.ft && !r.ret;
  let r = null, listed = false;
  if (tennis) {
    if (src.sport) r = await tryIt(async () => {
      const ev = await src.sport(path, [ymd(ko), ymd(ko + 86400e3)]);
      listed = tennisComps(ev).some((c) => String(c.id) === String(leg.espnId));
      return tennisFinal(ev, leg.espnId);
    });
  } else if (src.sportSummary) r = await tryIt(async () => { const x = nbaFinal(await src.sportSummary(path, leg.espnId)); listed = true; return x; });
  if (done(r)) return r;
  let cancelled = r?.cancelled ? r : null;
  let special = r?.ret || r?.walkover ? r : null; // retirement / walkover: the market's rule decides
  // still listed as scheduled / in play: look only near the listed start (the same sides can meet again a day apart);
  // listed as cancelled / postponed, or not listed at all: the same or adjacent day, any time (a moved start)
  const gap = cancelled || !listed ? MOVED_GAP_MS : NEAR_GAP_MS;
  const days = Number.isFinite(ko) ? [ymd(ko - 86400e3), ymd(ko), ymd(ko + 86400e3)] : [];
  if (!special && gap === MOVED_GAP_MS && src.sport && days.length) {
    const m = await tryIt(async () => espnOtherMoved(await src.sport(path, days), leg, MOVED_GAP_MS));
    if (done(m)) return m;
    if (m?.ret || m?.walkover) special = m;
  }
  if (!special && src.liveScore && days.length) {
    const evs = (await Promise.all(days.map((d) => tryIt(() => src.liveScore(tennis ? 'tennis' : 'basketball', d))))).flatMap((x) => x || []);
    const l = evs.length ? lsOther(evs, leg, lsTime, gap) : null;
    if (done(l)) return l;
    if (l?.ret || l?.walkover) special = l;
    else if (l?.cancelled && !cancelled) cancelled = l;
  }
  if (src.pmEvent) {
    const p = await tryIt(() => pmOtherFinal(leg, src, keys, gap));
    if (p) return p;
  }
  if (special) return tennisRule(special, leg);
  if (cancelled) return cancelled;
  if (err && !src.liveScore && !src.pmEvent) throw err; // nothing else to try
  return null;
}

/** v20: an NBA game's / tennis match's Polymarket event ids: the leg's own, else found by searching both names
 *  (last names / nicknames first, then full names) within MOVED_GAP_MS of the listed start. */
export async function pmOtherIds(leg, src, gap = MOVED_GAP_MS) {
  if (leg?.pmEvents?.length) return leg.pmEvents;
  if (!src.pmSearch || !leg?.home || !leg?.away) return [];
  const last = (n) => String(n).trim().split(/\s+/).slice(-1)[0];
  for (const q of [...new Set([`${last(leg.home)} ${last(leg.away)}`, `${leg.home} ${leg.away}`])]) {
    const ids = pmOtherEvents(await src.pmSearch(q), leg, gap);
    if (ids.length) return ids;
  }
  return [];
}

/** v20: the leg from Polymarket's resolution of its moneyline: {void} (fair price), tennis {ft 1-0 to the winner},
 *  NBA {results} (no score: Polymarket has none), or null. */
export async function pmOtherFinal(leg, src, keys = [leg.key], gap = MOVED_GAP_MS) {
  for (const id of await pmOtherIds(leg, src, gap)) {
    const ev = await src.pmEvent(id);
    const r = pmOtherResult((ev?.markets || []).map(slimPmRes), leg);
    if (!r) continue;
    if (r.void || leg.sport === 'tennis') return r;
    const results = {};
    for (const k of keys) { const g = gradeLeg(k, r.ft, null); if (g) results[k] = g; }
    return Object.keys(results).length ? { results, src: 'Polymarket' } : null;
  }
  return null;
}

/** v19: final of the same match under another ESPN event id (moved kick-off): same teams on the listed day or the days
 *  either side, completed. Sides swapped back when ESPN lists them the other way round. */
export async function espnMoved(leg, src) {
  const ko = leg.kickoff;
  const evs = await src.scoreboard([ymd(ko - 86400e3), ymd(ko), ymd(ko + 86400e3)]);
  let best = null;
  for (const e of evs || []) {
    if (String(e.id) === String(leg.matchId)) continue;
    const c = e.competitions?.[0];
    const t = Date.parse(e.date || c?.date || '');
    if (!c || !Number.isFinite(t) || Math.abs(t - ko) > MOVED_GAP_MS) continue;
    const side = (h) => (c.competitors || []).find((x) => x.homeAway === h)?.team?.displayName || '';
    const h = side('home'), a = side('away');
    const s = Math.min(teamSim(h, leg.home), teamSim(a, leg.away)), sw = Math.min(teamSim(h, leg.away), teamSim(a, leg.home));
    if (Math.max(s, sw) <= 0) continue;
    const r = finalScore({ header: { competitions: [{ ...c, status: c.status || e.status }] } });
    if (!final(r)) continue;
    const out = sw > s && r.ft ? { ft: { h: r.ft.a, a: r.ft.h }, ht: r.ht ? { h: r.ht.a, a: r.ht.h } : null } : r;
    if (!best || Math.abs(t - ko) < best.gap) best = { out: { ...out, src: 'ESPN' }, gap: Math.abs(t - ko) };
  }
  return best?.out || null;
}
const final = (r) => r && (r.ft || r.void);

/** The match's Polymarket event ids: the leg's own (v18+), else found by searching both team names (v19). */
export async function pmEventIds(leg, src) {
  if (leg?.pmEvents?.length) return leg.pmEvents;
  if (!src.pmSearch || !leg?.home || !leg?.away) return [];
  const hits = pmMatchEvents(await src.pmSearch(`${leg.home} ${leg.away}`), leg.home, leg.away, leg.kickoff, MOVED_GAP_MS);
  const ids = new Set(hits.map((h) => h.id));
  if (src.pmEventsBySlug) for (const h of hits.filter((x) => !x.more && x.slug)) {
    try { for (const e of await src.pmEventsBySlug(`${h.slug}-more-markets`)) if (e?.id) ids.add(String(e.id)); } catch { /* main event only */ }
  }
  return [...ids];
}

/** Polymarket fallback: per-key results from the final resolution of the match's markets (and the full-time score
 *  when the team-total ladders pin it), or null if none is final. Only void results = Polymarket cancelled it. */
export async function pmFinal(leg, src, keys) {
  const ids = await pmEventIds(leg, src);
  if (!ids.length) return null;
  const evs = await Promise.all(ids.map((id) => src.pmEvent(id)));
  const markets = evs.flatMap((e) => e?.markets || []).map(slimPmRes);
  const ft = pmScore(markets, leg.home, leg.away);
  const results = {};
  for (const k of keys) {
    const r = pmLegResult(k, markets, leg.home, leg.away) || (ft && !/^H[12]/.test(k) ? gradeLeg(k, ft, null) : null);
    if (r) results[k] = r;
  }
  if (!Object.keys(results).length) return null;
  return { results, ...(ft ? { ft, ht: null } : {}), src: 'Polymarket' };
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
    // a cancelled / postponed status alone is not a verdict: void only once nothing has a final CANCEL_WAIT_MS later
    if (s?.cancelled) {
      const confirmed = (s.postponedBy?.length || 0) >= CONFIRM_SOURCES;
      s = (confirmed && now - ko >= FINISH_MS) || now - ko >= CANCEL_WAIT_MS ? { void: true, reason: confirmed ? 'postponed' : s.reason || 'cancelled' } : null;
    }
    if (!s && now - ko >= GIVE_UP_MS) s = { void: true, reason: 'no result' };
    // partly resolved on Polymarket after four days: the markets still open are void
    if (s?.results && now - ko >= GIVE_UP_MS) for (const k of keys) s.results[k] ||= 'void';
    if (s) scores.set(id, s);
  }
  return scores.size ? applyGrades(day, scores) : day;
}

/** Throws unless `after` differs from `before` only in leg results/scores and the tier results they imply:
 *  grading must never change a published pick, its odds, its order or the set of tiers and legs. A settled leg never
 *  changes, except (allowVoidFix, v19 re-check) a void leg that a final score later shows was played -> won / lost. */
export function assertResultsOnly(before, after, { allowVoidFix = false } = {}) {
  const strip = (d) => JSON.stringify({ ...d, tiers: d.tiers.map(({ result, settled, ...t }) => ({ ...t, legs: t.legs.map(({ result: r, score, ht, voidReason, ...l }) => l) })) });
  if (strip(before) !== strip(after)) throw new Error(`grading would change published picks of ${before.date}`);
  for (const t of before.tiers) for (const l of t.legs) {
    if (l.result && l.result !== 'pending') {
      const a = after.tiers.find((x) => x.id === t.id)?.legs.find((x) => String(x.matchId) === String(l.matchId) && x.key === l.key);
      if (a?.result === l.result) continue;
      if (allowVoidFix && l.result === 'void' && (a?.result === 'won' || a?.result === 'lost')) continue;
      throw new Error(`grading would change a settled leg of ${before.date}`);
    }
  }
}

/** v19: re-check void legs (football; v20 NBA and tennis too) (kick-off within RECHECK_DAYS of now, or all with maxAgeMs Infinity) against every
 *  source; a leg any source shows was played gets its real result and score. Nothing else changes. */
export async function recheckVoids(day, src, now, { maxAgeMs = RECHECK_DAYS * 86400e3 } = {}) {
  const due = new Map();
  for (const t of day.tiers) for (const l of t.legs) {
    if (l.result !== 'void' || now - l.kickoff > maxAgeMs) continue; // every sport (v20: NBA and tennis too)
    const id = String(l.matchId);
    if (!due.has(id)) due.set(id, new Set());
    due.get(id).add(l.key);
  }
  if (!due.size) return day;
  const fixes = new Map(); // matchId -> {key -> {result, score, ht}}
  for (const [id, keys] of due) {
    const leg = day.tiers.flatMap((t) => t.legs).find((l) => String(l.matchId) === id);
    let s = null;
    try { s = await legFinal(leg, src, [...keys]); } catch { /* next run */ }
    if (!s || s.void || s.cancelled) continue;
    const f = {};
    for (const k of keys) {
      const r = s.results?.[k] || (s.ft ? gradeLeg(k, s.ft, s.ht) : null);
      if (r === 'won' || r === 'lost') f[k] = { result: r, ...(s.ft ? { score: `${s.ft.h}-${s.ft.a}`, ...(s.ht ? { ht: `${s.ht.h}-${s.ht.a}` } : {}) } : {}) };
    }
    if (Object.keys(f).length) fixes.set(id, f);
  }
  if (!fixes.size) return day;
  const tiers = day.tiers.map((t) => {
    const legs = t.legs.map((l) => { if (!(l.result === 'void' && fixes.get(String(l.matchId))?.[l.key])) return l; const { voidReason, ...rest } = l; return { ...rest, ...fixes.get(String(l.matchId))[l.key] }; });
    return withSettled({ ...t, legs, result: tierResult(legs) });
  });
  return { ...day, tiers };
}

/** Grade every live day that still has pending legs and rewrite the files that changed.
 *  Returns { days, changed } (days in file order, graded). */
export async function gradeAll({ dir, src, now = Date.now(), log = console.log, recheck = false, recheckAgeMs } = {}) {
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
    if (recheck) {
      const r = await recheckVoids(d, src, now, recheckAgeMs ? { maxAgeMs: recheckAgeMs } : {});
      if (r !== d && JSON.stringify(r) !== JSON.stringify(d)) {
        assertResultsOnly(d, r, { allowVoidFix: true });
        await writeJson(join(dir, f), r); log(`corrected void legs of ${d.date}`); d = r; changed++;
      }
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
  const { days } = await gradeAll({ dir, src, now, log, recheck: true });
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
