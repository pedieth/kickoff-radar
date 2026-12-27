// Day 1 (2026-12-28): the 2026-12-27 trial combo is retired, the public record starts at FIRST_DAY, and every page
// handles zero history cleanly. Also the selection rule: never one match twice in a tier, and a match two tiers share
// only when no equally likely unused match exists. Run: npm test
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readdir, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as L from '../docs/js/combo-lib.js';
import { runDaily, buildIndex } from '../scripts/combo-daily.mjs';
import { renderRecord, renderNotYet, renderSitemap, renderDay } from '../docs/js/tips-pages.js';
import { shareSvg, writeShareImage } from '../scripts/share-image.mjs';
import { payload } from '../scripts/indexnow.mjs';
import { json } from './helpers/fake-dom.js';

const realNow = Date.now;
const realFetch = globalThis.fetch;
const realCaches = globalThis.caches;
afterEach(() => { Date.now = realNow; globalThis.fetch = realFetch; globalThis.caches = realCaches; });

const BEFORE = Date.parse('2026-12-27T21:15:00Z');   // 00:45 Tehran on 28 Dec: still the trial's combo day
const NIGHT = Date.parse('2026-12-28T03:00:00Z');    // the 03:00 UTC grading run before Day 1 is published
const DAY1 = Date.parse('2026-12-28T09:30:00Z');

test('FIRST_DAY, isLive, dayNumber and the day label', () => {
  assert.equal(L.FIRST_DAY, '2026-12-28');
  assert.equal(L.isLive('2026-12-27'), false);
  assert.equal(L.isLive('2026-12-28'), true);
  assert.equal(L.isLive(undefined), false);
  assert.equal(L.isLive('nope'), false);
  assert.equal(L.dayNumber('2026-12-27'), null);
  assert.equal(L.dayNumber('2026-12-28'), 1);
  assert.equal(L.dayNumber('2027-01-01'), 5);
  assert.equal(L.dayTitleLabel('2026-12-28'), 'Day 1 · Mon 28 Dec 2026');
  assert.equal(L.dayTitleLabel('2026-12-27'), 'Sun 27 Dec 2026');
});

test('notPublished: before Day 1 it points at Day 1, after it at the current day', () => {
  const a = L.notPublished(BEFORE);
  assert.deepEqual([a.published, a.date, a.day, a.publishAt], [false, '2026-12-28', 1, DAY1]);
  const b = L.notPublished(Date.parse('2026-12-29T10:00:00Z'));
  assert.deepEqual([b.date, b.day, b.publishAt], ['2026-12-29', 2, Date.parse('2026-12-29T09:30:00Z')]);
});

test('daily job: never publishes, grades or lists a day before Day 1 (03:00 UTC run on 28 Dec)', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kr-day1-'));
  // a stray copy of the trial with a pending leg that would be due for grading
  const trial = { date: '2026-12-27', tiers: [{ id: 'banker', name: 'Easy', legs: [{ matchId: '9', key: '1X2:H', kickoff: Date.parse('2026-12-27T15:00:00Z'), result: 'pending' }] }] };
  await writeFile(join(dir, '2026-12-27.json'), JSON.stringify(trial));
  const calls = [];
  const src = { scoreboard: async () => { calls.push('scoreboard'); return []; }, summary: async () => { calls.push('summary'); return null; } };
  const logs = [];
  const idx = await runDaily({ now: NIGHT, dir, src, log: (s) => logs.push(s) });
  assert.deepEqual(calls, [], 'nothing fetched: no grading of the trial, no build');
  assert.deepEqual(idx.days, []);
  assert.deepEqual([idx.record.all.legs, idx.record.all.legRate, idx.record.last30.comboRate], [0, null, null]);
  assert.deepEqual((await readdir(dir)).sort(), ['2026-12-27.json', 'index.json']);
  assert.equal(JSON.parse(await readFile(join(dir, '2026-12-27.json'), 'utf8')).tiers[0].legs[0].result, 'pending', 'trial left untouched');
  assert.ok(logs.some((s) => /before Day 1/.test(s)));
});

test('buildIndex drops days before Day 1 even when handed one', () => {
  const day = (date) => ({ date, tiers: [{ id: 'banker', name: 'Easy', total: 1.3, legs: [{ result: 'won' }, { result: 'won' }, { result: 'won' }] }] });
  const idx = buildIndex([day('2026-12-27'), day('2026-12-28')], DAY1 + 86400e3);
  assert.deepEqual(idx.days.map((d) => d.date), ['2026-12-28']);
  assert.equal(idx.record.all.legs, 3);
});

test('the committed index has no history and no trial day', async () => {
  const idx = JSON.parse(await readFile(new URL('../docs/data/combos/index.json', import.meta.url), 'utf8'));
  assert.ok(idx.days.every((d) => L.isLive(d.date)), 'only Day 1 onwards');
  assert.ok(!existsSync(new URL('../docs/data/combos/2026-12-27.json', import.meta.url)), 'trial moved out of docs/');
  assert.ok(!existsSync(new URL('../docs/data/combos/2026-12-27.png', import.meta.url)));
});

const EMPTY = { v: 1, updatedAt: BEFORE, record: { last30: buildIndex([], BEFORE).record.last30, all: buildIndex([], BEFORE).record.all }, days: [] };
const STALE = { ...EMPTY, days: [{ date: '2026-12-27', label: 'Sun 27 Dec 2026', tiers: [{ id: 'banker', name: 'Easy', total: 1.43, legs: 3, won: 0, lost: 0, result: 'pending' }] }] };

test('zero history: record, not-yet page and sitemap render cleanly (no NaN, no trial, Day 1 named)', () => {
  for (const idx of [EMPTY, STALE, null]) {
    const r = renderRecord(idx, BEFORE);
    assert.doesNotMatch(r, /NaN|undefined|tips\/2026-12-27|27 Dec|—/);
    assert.match(r, /no graded picks yet/);
    assert.match(r, /Day 1, Mon 28 Dec 2026/);
    const n = renderNotYet(idx, BEFORE);
    assert.doesNotMatch(n, /NaN|undefined|tips\/2026-12-27|27 Dec|yesterday/i);
    assert.match(n, /Day 1 of the public record is published on Mon 28 Dec 2026/);
    const s = renderSitemap(idx, BEFORE);
    assert.doesNotMatch(s, /tips\/2026-12-27/);
    assert.match(s, /\/tips\/record/);
  }
  // Day 1 itself: no previous-day link, labelled Day 1
  const day1 = { date: '2026-12-28', publishedAt: DAY1, tiers: [{ id: 'banker', name: 'Easy', total: 1.51, prob: 0.669, legs: [{ matchId: '1', home: 'FC Porto', away: 'Nacional', league: 'Primeira Liga', kickoff: DAY1 + 3600e3, key: 'OU:1.5:O', pick: 'Over 1.5 goals', odds: 1.13, src: 'Polymarket', basis: 'Betfair Exchange', prob: 0.895, reason: 'Over 1.5 in 5/5 FC Porto and 3/5 Nacional games · market 88%' }] }] };
  const h = renderDay(day1, { ...STALE, days: [...STALE.days, { date: '2026-12-28', tiers: [] }] }, { now: DAY1 + 60e3 });
  assert.match(h, /Day 1 · Mon 28 Dec 2026/);
  assert.doesNotMatch(h, /rel="prev"|tips\/2026-12-27|27 Dec|NaN/);
  assert.match(h, /chance 90% \(Betfair Exchange\) · odds Polymarket/);
  assert.doesNotMatch(h, /market 88%/, 'the market share is already in the chance');
});

test('zero history: share image says Day 1 and never shows the trial as the previous day', async () => {
  const day1 = { date: '2026-12-28', tiers: [{ id: 'banker', name: 'Easy', total: 1.5, legs: [] }] };
  const trial = { date: '2026-12-27', label: 'Sun 27 Dec 2026', tiers: [{ id: 'banker', name: 'Easy', result: 'lost' }] };
  const svg = shareSvg(day1, trial, EMPTY.record.last30);
  assert.match(svg, /Day 1 · Mon 28 Dec 2026/);
  assert.match(svg, /Day 1 of the public record/);
  assert.doesNotMatch(svg, /Sun 27 Dec|NaN/);
  const dir = await mkdtemp(join(tmpdir(), 'kr-img1-'));
  await writeFile(join(dir, '2026-12-27.json'), JSON.stringify(trial));
  assert.equal(await writeShareImage({ dir, date: '2026-12-27', render: async (s) => Buffer.from(s) }), null, 'no image for the trial');
  assert.deepEqual(payload('2026-12-28', '2026-12-27').urlList.filter((u) => u.includes('2026-12-27')), []);
});

/* ---------- worker before Day 1 ---------- */

const worker = async () => (await import('../docs/_worker.js')).default;
const env = { ASSETS: { fetch: async (r) => new Response(`asset ${new URL(r.url).pathname}`, { headers: { 'content-type': 'image/png' } }) } };
const wctx = { waitUntil() {} };
function upstream(files) {
  const urls = [];
  const store = new Map();
  globalThis.caches = { default: { match: async (k) => store.get(k.url)?.clone(), put: async (k, r) => { store.set(k.url, r); } } };
  globalThis.fetch = async (u) => {
    urls.push(String(u));
    const name = String(u).split('/').pop().split('?')[0];
    return files[name] ? json(files[name]) : new Response('404: Not Found', { status: 404 });
  };
  return urls;
}
const get = async (p) => (await worker()).fetch(new Request(`https://kickoff-radar.pages.dev${p}`), env, wctx);

test('worker before Day 1: the trial is gone everywhere and every route answers cleanly', async () => {
  Date.now = () => BEFORE;
  // even if raw GitHub still served the old files for a few minutes
  const urls = upstream({ 'index.json': STALE, '2026-12-27.json': { date: '2026-12-27', tiers: [] } });
  const c = await get('/api/combo');
  assert.equal(c.status, 200);
  const d = await c.json();
  assert.deepEqual([d.published, d.date, d.tiers], [false, '2026-12-28', undefined]);
  const t = await get('/tips/2026-12-27');
  assert.equal(t.status, 404);
  const today = await get('/tips/today');
  assert.equal(today.status, 200);
  const th = await today.text();
  assert.match(th, /Day 1/);
  assert.doesNotMatch(th, /tips\/2026-12-27|27 Dec/);
  for (const p of ['/tips/record', '/sitemap.xml']) {
    const r = await get(p);
    assert.equal(r.status, 200, p);
    assert.doesNotMatch(await r.text(), /tips\/2026-12-27|27 Dec|NaN/, p);
  }
  assert.equal((await get('/tips/img/2026-12-27.png')).status, 404);
  assert.ok(!urls.some((u) => u.endsWith('2026-12-27.json')), 'the trial file is never fetched');
});

/* ---------- Combo tab with zero history ---------- */

test('Combo tab before Day 1: "Day 1 is on the way", no History, no record line, no trial', async () => {
  Date.now = () => BEFORE;
  const { el, installGlobals, settle } = await import('./helpers/fake-dom.js');
  installGlobals();
  const urls = upstream({ 'index.json': STALE, '2026-12-27.json': { date: '2026-12-27', tiers: [{ id: 'banker', name: 'Easy', legs: [] }] } });
  const mod = await import('../docs/js/combo.js?day1=1');
  const root = el();
  mod.initCombo({ root });
  mod.showCombo();
  await settle();
  const h = root.querySelector('#combo-list').innerHTML;
  assert.match(h, /Day 1 is on the way/);
  assert.match(h, /13:00 Iran time/);
  assert.doesNotMatch(h, /History|Last 30 days|NaN|undefined|27 Dec|yesterday/i);
  assert.ok(!urls.some((u) => /2026-12-27\.json/.test(u)), 'never asks for the trial file');
});

test('Combo tab on Day 2: day numbers on each row, Day 1 in history', async () => {
  const now = Date.parse('2026-12-29T12:00:00Z');
  Date.now = () => now;
  const { el, installGlobals, settle } = await import('./helpers/fake-dom.js');
  installGlobals();
  const leg = { matchId: '1', home: 'A', away: 'B', league: 'Primeira Liga', kickoff: now + 3600e3, key: '1X2:H', pick: 'A to win', odds: 1.2, result: 'pending' };
  const today = { date: '2026-12-29', tiers: [{ id: 'banker', name: 'Easy', lo: 1.1, hi: 1.3, legs: [leg], total: 1.2 }] };
  const idx = { ...EMPTY, days: [{ date: '2026-12-29', tiers: [] }, { date: '2026-12-28', tiers: [{ id: 'banker', name: 'Easy', result: 'won', total: 1.5, legs: 3 }] }, ...STALE.days] };
  upstream({ 'index.json': idx, '2026-12-29.json': today });
  const mod = await import('../docs/js/combo.js?day2=1');
  const root = el();
  mod.initCombo({ root });
  mod.showCombo();
  await settle();
  const h = root.querySelector('#combo-list').innerHTML;
  assert.match(h, /Day 2<\/b>/);
  assert.match(h, /Day 1<\/b>/);
  assert.doesNotMatch(h, /27 Dec/);
});

/* ---------- selection: no duplicate match ---------- */

let n = 0;
function an(id, legs, lg = 'L1') {
  return { match: { id, league: { id: lg, name: lg, order: 1 }, home: { name: `H${id}`, short: `H${id}` }, away: { name: `A${id}`, short: `A${id}` }, kickoff: 1e12 + (n++) * 6e5 }, st: null, inj: { home: null, away: null }, legs: legs.map(([key, odds, prob]) => ({ key, odds, src: 'Bet365', prob, market: prob, model: null, injury: 0, move: 0, weather: 0, learn: 0, ev: prob * odds - 1, reason: 'r' })) };
}

test('selection: a match is never used twice in one tier, even when its other markets fit the band', () => {
  const list = [an('m1', [['1X2:H', 1.2, 0.86], ['DC:1X', 1.15, 0.9], ['OU:1.5:O', 1.25, 0.82]]), an('m2', [['1X2:H', 1.28, 0.8]])];
  const [easy] = L.selectCombo(list, { seed: 's' });
  assert.deepEqual(easy.legs.map((l) => l.matchId).sort(), ['m1', 'm2'], 'only two matches, so only two legs');
  assert.equal(easy.short, 2);
});

test('selection: a shared match is swapped for an equally likely unused one (and kept when none exists)', () => {
  const T = [L.TIERS[0], L.TIERS[1]];
  // Easy's best leg is on m1 (higher edge breaks the tie); Medium's only match is m1; m2 is just as likely for Easy
  const mk = () => [an('m1', [['1X2:H', 1.22, 0.9], ['DC:1X', 1.5, 0.7]]), an('m2', [['1X2:H', 1.2, 0.9]])];
  const off = L.selectCombo(mk(), { seed: 's', tiers: T, perTier: 1, repair: null });
  assert.deepEqual(off.map((t) => t.legs[0].matchId), ['m1', 'm1'], 'greedy alone shares m1');
  const on = L.selectCombo(mk(), { seed: 's', tiers: T, perTier: 1 });
  assert.deepEqual(on.map((t) => t.legs[0].matchId), ['m2', 'm1'], 'repair (default) avoids the reuse');
  // m2 clearly less likely: the shared match stays (filling the tier beats a weaker leg)
  const weaker = [an('m1', [['1X2:H', 1.22, 0.9], ['DC:1X', 1.5, 0.7]]), an('m2', [['1X2:H', 1.2, 0.85]])];
  assert.deepEqual(L.selectCombo(weaker, { seed: 's', tiers: T, perTier: 1 }).map((t) => t.legs[0].matchId), ['m1', 'm1']);
});

test('selection: random slates never repeat a match inside a tier and share one only when the tier needs it', () => {
  let seed = 7;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return seed / 2 ** 31; };
  for (let k = 0; k < 150; k++) {
    const m = 2 + Math.floor(rnd() * 12);
    const list = Array.from({ length: m }, (_, i) => an(`k${k}m${i}`, ['1X2:H', '1X2:A', 'DC:1X', 'OU:2.5:O', 'OU:2.5:U'].map((key) => { const odds = Math.round((1.08 + rnd() * 1.4) * 100) / 100; return [key, odds, Math.min(0.97, 1 / odds + (rnd() - 0.5) * 0.04)]; }), `L${i % 3}`));
    const out = L.selectCombo(list, { seed: `d${k}` });
    const seen = new Map();
    for (const t of out) {
      const ids = t.legs.map((l) => l.matchId);
      assert.equal(new Set(ids).size, ids.length, `slate ${k} ${t.name}: duplicate match`);
      for (const id of ids) seen.set(id, (seen.get(id) || 0) + 1);
    }
    const used = new Set(seen.keys());
    const spare = list.filter((a) => !used.has(a.match.id));
    const fits = (i) => spare.some((a) => a.legs.some((l) => L.inTier(l.odds, L.TIERS[i]) && l.ev >= L.MIN_EV));
    // a shared match means the tier that took it second had no unused match left in its band
    for (const [id, c] of seen) {
      if (c < 2) continue;
      const holders = out.map((t, i) => (t.legs.some((l) => l.matchId === id) ? i : -1)).filter((i) => i >= 0);
      assert.ok(holders.some((i) => !fits(i)), `slate ${k}: ${id} shared while every holder had an unused match`);
    }
  }
});
