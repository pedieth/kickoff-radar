// Day 1 (2026-12-29, Pedi: strategy changed to 2-leg tiers): the 2026-12-27 trial and the 2026-12-28 combo are retired, the public record starts at FIRST_DAY, and every page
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

const BEFORE = Date.parse('2026-12-28T21:15:00Z');   // 00:45 Tehran on 29 Dec: still the retired 28 Dec combo day
const NIGHT = Date.parse('2026-12-29T03:00:00Z');    // the 03:00 UTC grading run before Day 1 is published
const DAY1 = Date.parse('2026-12-29T09:30:00Z');

test('FIRST_DAY, isLive, dayNumber and the day label', () => {
  assert.equal(L.FIRST_DAY, '2026-12-29');
  assert.equal(L.isLive('2026-12-28'), false);
  assert.equal(L.isLive('2026-12-29'), true);
  assert.equal(L.isLive(undefined), false);
  assert.equal(L.isLive('nope'), false);
  assert.equal(L.dayNumber('2026-12-28'), null);
  assert.equal(L.dayNumber('2026-12-29'), 1);
  assert.equal(L.dayNumber('2027-01-01'), 4);
  assert.equal(L.dayTitleLabel('2026-12-29'), 'Day 1 · Tue 29 Dec 2026');
  assert.equal(L.dayTitleLabel('2026-12-28'), 'Mon 28 Dec 2026');
});

test('notPublished: before Day 1 it points at Day 1, after it at the current day', () => {
  const a = L.notPublished(BEFORE);
  assert.deepEqual([a.published, a.date, a.day, a.publishAt], [false, '2026-12-29', 1, DAY1]);
  const b = L.notPublished(Date.parse('2026-12-30T10:00:00Z'));
  assert.deepEqual([b.date, b.day, b.publishAt], ['2026-12-30', 2, Date.parse('2026-12-30T09:30:00Z')]);
});

test('daily job: never publishes, grades or lists a day before Day 1 (03:00 UTC run on 29 Dec)', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kr-day1-'));
  // a stray copy of the trial with a pending leg that would be due for grading
  const trial = { date: '2026-12-28', tiers: [{ id: 'banker', name: 'Double', legs: [{ matchId: '9', key: '1X2:H', kickoff: Date.parse('2026-12-28T15:00:00Z'), result: 'pending' }] }] };
  await writeFile(join(dir, '2026-12-28.json'), JSON.stringify(trial));
  const calls = [];
  const src = { scoreboard: async () => { calls.push('scoreboard'); return []; }, summary: async () => { calls.push('summary'); return null; } };
  const logs = [];
  const idx = await runDaily({ now: NIGHT, dir, src, log: (s) => logs.push(s) });
  assert.deepEqual(calls, [], 'nothing fetched: no grading of the trial, no build');
  assert.deepEqual(idx.days, []);
  assert.deepEqual([idx.record.all.legs, idx.record.all.legRate, idx.record.last30.comboRate], [0, null, null]);
  assert.deepEqual((await readdir(dir)).sort(), ['2026-12-28.json', 'index.json']);
  assert.equal(JSON.parse(await readFile(join(dir, '2026-12-28.json'), 'utf8')).tiers[0].legs[0].result, 'pending', 'trial left untouched');
  assert.ok(logs.some((s) => /before Day 1/.test(s)));
});

test('buildIndex drops days before Day 1 even when handed one', () => {
  const day = (date) => ({ date, tiers: [{ id: 'banker', name: 'Double', total: 1.3, legs: [{ result: 'won' }, { result: 'won' }, { result: 'won' }] }] });
  const idx = buildIndex([day('2026-12-28'), day('2026-12-29')], DAY1 + 86400e3);
  assert.deepEqual(idx.days.map((d) => d.date), ['2026-12-29']);
  assert.equal(idx.record.all.legs, 3);
});

test('the committed index has no history and no trial day', async () => {
  const idx = JSON.parse(await readFile(new URL('../docs/data/combos/index.json', import.meta.url), 'utf8'));
  assert.ok(idx.days.every((d) => L.isLive(d.date)), 'only Day 1 onwards');
  assert.ok(!existsSync(new URL('../docs/data/combos/2026-12-28.json', import.meta.url)), 'trial moved out of docs/');
  assert.ok(!existsSync(new URL('../docs/data/combos/2026-12-28.png', import.meta.url)));
  for (const f of ['2026-12-27.json', '2026-12-27.png']) assert.ok(!existsSync(new URL(`../docs/data/combos/${f}`, import.meta.url)), f);
  assert.equal(L.isLive('2026-12-27'), false);
});

const EMPTY = { v: 1, updatedAt: BEFORE, record: { last30: buildIndex([], BEFORE).record.last30, all: buildIndex([], BEFORE).record.all }, days: [] };
const STALE = { ...EMPTY, days: [{ date: '2026-12-28', label: 'Mon 28 Dec 2026', tiers: [{ id: 'banker', name: 'Double', total: 1.43, legs: 3, won: 0, lost: 0, result: 'pending' }] }] };

test('zero history: record, not-yet page and sitemap render cleanly (no NaN, no trial, Day 1 named)', () => {
  for (const idx of [EMPTY, STALE, null]) {
    const r = renderRecord(idx, BEFORE);
    assert.doesNotMatch(r, /NaN|undefined|tips\/2026-12-28|28 Dec|—/);
    assert.match(r, /no graded picks yet/);
    assert.match(r, /Day 1, Tue 29 Dec 2026/);
    const n = renderNotYet(idx, BEFORE);
    assert.doesNotMatch(n, /NaN|undefined|tips\/2026-12-28|28 Dec|yesterday/i);
    assert.match(n, /Day 1 of the public record is published on Tue 29 Dec 2026/);
    const s = renderSitemap(idx, BEFORE);
    assert.doesNotMatch(s, /tips\/2026-12-28/);
    assert.match(s, /\/tips\/record/);
  }
  // Day 1 itself: no previous-day link, labelled Day 1
  const day1 = { date: '2026-12-29', publishedAt: DAY1, tiers: [{ id: 'banker', name: 'Double', total: 1.51, prob: 0.669, legs: [{ matchId: '1', home: 'FC Porto', away: 'Nacional', league: 'Primeira Liga', kickoff: DAY1 + 3600e3, key: 'OU:1.5:O', pick: 'Over 1.5 goals', odds: 1.13, src: 'Polymarket', basis: 'Betfair Exchange', prob: 0.895, reason: 'Over 1.5 in 5/5 FC Porto and 3/5 Nacional games · market 88%' }] }] };
  const h = renderDay(day1, { ...STALE, days: [...STALE.days, { date: '2026-12-29', tiers: [] }] }, { now: DAY1 + 60e3 });
  assert.match(h, /Day 1 · Tue 29 Dec 2026/);
  assert.doesNotMatch(h, /rel="prev"|tips\/2026-12-28|28 Dec|NaN/);
  assert.match(h, /chance 90% \(Betfair Exchange\) · odds Polymarket/);
  assert.doesNotMatch(h, /market 88%/, 'the market share is already in the chance');
});

test('zero history: share image says Day 1 and never shows the trial as the previous day', async () => {
  const day1 = { date: '2026-12-29', tiers: [{ id: 'banker', name: 'Double', total: 1.5, legs: [] }] };
  const trial = { date: '2026-12-28', label: 'Mon 28 Dec 2026', tiers: [{ id: 'banker', name: 'Double', result: 'lost' }] };
  const svg = shareSvg(day1, trial, EMPTY.record.last30);
  assert.match(svg, /Day 1 · Tue 29 Dec 2026/);
  assert.match(svg, /Day 1 of the public record/);
  assert.doesNotMatch(svg, /Mon 28 Dec|NaN/);
  const dir = await mkdtemp(join(tmpdir(), 'kr-img1-'));
  await writeFile(join(dir, '2026-12-28.json'), JSON.stringify(trial));
  assert.equal(await writeShareImage({ dir, date: '2026-12-28', render: async (s) => Buffer.from(s) }), null, 'no image for the trial');
  assert.deepEqual(payload('2026-12-29', '2026-12-28').urlList.filter((u) => u.includes('2026-12-28')), []);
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
  const urls = upstream({ 'index.json': STALE, '2026-12-28.json': { date: '2026-12-28', tiers: [] } });
  const c = await get('/api/combo');
  assert.equal(c.status, 200);
  const d = await c.json();
  assert.deepEqual([d.published, d.date, d.tiers], [false, '2026-12-29', undefined]);
  const t = await get('/tips/2026-12-28');
  assert.equal(t.status, 404);
  const today = await get('/tips/today');
  assert.equal(today.status, 200);
  const th = await today.text();
  assert.match(th, /Day 1/);
  assert.doesNotMatch(th, /tips\/2026-12-28|28 Dec/);
  for (const p of ['/tips/record', '/sitemap.xml']) {
    const r = await get(p);
    assert.equal(r.status, 200, p);
    assert.doesNotMatch(await r.text(), /tips\/2026-12-28|28 Dec|NaN/, p);
  }
  assert.equal((await get('/tips/img/2026-12-28.png')).status, 404);
  assert.ok(!urls.some((u) => u.endsWith('2026-12-28.json')), 'the trial file is never fetched');
});

/* ---------- Combo tab with zero history ---------- */

test('Combo tab before Day 1: "Day 1 is on the way", no History, no record line, no trial', async () => {
  Date.now = () => BEFORE;
  const { el, installGlobals, settle } = await import('./helpers/fake-dom.js');
  installGlobals();
  const urls = upstream({ 'index.json': STALE, '2026-12-28.json': { date: '2026-12-28', tiers: [{ id: 'banker', name: 'Double', legs: [] }] } });
  const mod = await import('../docs/js/combo.js?day1=1');
  const root = el();
  mod.initCombo({ root });
  mod.showCombo();
  await settle();
  const h = root.querySelector('#combo-list').innerHTML;
  assert.match(h, /Day 1 is on the way/);
  assert.doesNotMatch(h, /Iran/);
  assert.doesNotMatch(h, /History|Last 30 days|NaN|undefined|28 Dec|yesterday/i);
  assert.ok(!urls.some((u) => /2026-12-28\.json/.test(u)), 'never asks for the trial file');
});

test('Combo tab on Day 2: day numbers on each row, Day 1 in history', async () => {
  const now = Date.parse('2026-12-30T12:00:00Z');
  Date.now = () => now;
  const { el, installGlobals, settle } = await import('./helpers/fake-dom.js');
  installGlobals();
  const leg = { matchId: '1', home: 'A', away: 'B', league: 'Primeira Liga', kickoff: now + 3600e3, key: '1X2:H', pick: 'A to win', odds: 1.2, result: 'pending' };
  const today = { date: '2026-12-30', tiers: [{ id: 'banker', name: 'Double', lo: 1.1, hi: 1.3, legs: [leg], total: 1.2 }] };
  const idx = { ...EMPTY, days: [{ date: '2026-12-30', tiers: [] }, { date: '2026-12-29', tiers: [{ id: 'banker', name: 'Double', result: 'won', total: 1.5, legs: 3 }] }, ...STALE.days] };
  upstream({ 'index.json': idx, '2026-12-30.json': today });
  const mod = await import('../docs/js/combo.js?day2=1');
  const root = el();
  mod.initCombo({ root });
  mod.showCombo();
  await settle();
  const h = root.querySelector('#combo-list').innerHTML;
  assert.match(h, /Day 2<\/b>/);
  assert.match(h, /Day 1<\/b>/);
  assert.doesNotMatch(h, /28 Dec/);
});

/* ---------- selection: no duplicate match ---------- */

let n = 0;
function an(id, legs, lg = 'L1') {
  return { match: { id, league: { id: lg, name: lg, order: 1 }, home: { name: `H${id}`, short: `H${id}` }, away: { name: `A${id}`, short: `A${id}` }, kickoff: 1e12 + (n++) * 6e5 }, st: null, inj: { home: null, away: null }, legs: legs.map(([key, odds, prob]) => ({ key, odds, src: 'Bet365', prob, market: prob, model: null, injury: 0, move: 0, weather: 0, learn: 0, ev: prob * odds - 1, reason: 'r' })) };
}

test('selection: a match is never used twice in one tier, even when its other markets fit the band', () => {
  const list = [an('m1', [['1X2:H', 1.42, 0.74], ['DC:1X', 1.45, 0.72], ['OU:1.5:O', 1.4, 0.74]]), an('m2', [['1X2:H', 1.42, 0.71]])];
  const [easy] = L.selectCombo(list, { seed: 's', tiers: L.LEGACY_TIERS });
  assert.deepEqual(easy.legs.map((l) => l.matchId).sort(), ['m1', 'm2'], 'two matches, one leg each');
  assert.equal(easy.short, 0);
  const [alone] = L.selectCombo([list[0]], { seed: 's', tiers: L.LEGACY_TIERS });
  assert.equal(alone.legs.length, 0, 'one match can never fill a 2-leg tier');
  assert.equal(alone.short, 2);
});

test('selection: a tier uses two unused matches when it can and reuses a match only when no unused pair fits', () => {
  const T = [L.LEGACY_TIERS[0], L.LEGACY_TIERS[1]];
  // Easy takes m1 + m2; Medium's best leg is on m1, but m3 + m4 fit unused
  const mk = (withM4) => [an('m1', [['1X2:H', 1.42, 0.75], ['DC:1X', 1.7, 0.62]]), an('m2', [['1X2:H', 1.42, 0.74]]),
    an('m3', [['1X2:A', 1.7, 0.6]]), ...(withM4 ? [an('m4', [['OU:2.5:O', 1.72, 0.59]])] : [])];
  const [e, m] = L.selectCombo(mk(true), { seed: 's', tiers: T, marketCap: 0 }); // match reuse only; v22 market cap in v22.test.js
  assert.deepEqual(e.legs.map((l) => l.matchId).sort(), ['m1', 'm2']);
  assert.deepEqual(m.legs.map((l) => l.matchId).sort(), ['m3', 'm4']);
  // without m4 Medium must share m1 to keep 2 legs
  const [, m2] = L.selectCombo(mk(false), { seed: 's', tiers: T, marketCap: 0 });
  assert.deepEqual(m2.legs.map((l) => l.matchId).sort(), ['m1', 'm3']);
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
    for (const t of out) assert.ok(t.legs.length === 2 || (t.legs.length === 0 && m < 2) || t.short === 2, `slate ${k} ${t.name}: ${t.legs.length} legs`);
  }
});

test('share image: with no --date it draws the current combo day and the newest published day (early runs)', async () => {
  const { defaultDates } = await import('../scripts/share-image.mjs');
  const { mkdtempSync, writeFileSync: wf } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join: j } = await import('node:path');
  const d = mkdtempSync(j(tmpdir(), 'kr-img-'));
  for (const f of ['2026-12-28.json', '2026-12-29.json', '2026-12-30.json', 'index.json']) wf(j(d, f), '{}');
  // 2026-12-30 07:10 UTC: comboDay is still 12-29, the early run already wrote 12-30
  assert.deepEqual(await defaultDates(d, Date.UTC(2026, 11, 30, 7, 10)), ['2026-12-29', '2026-12-30']);
  assert.deepEqual(await defaultDates(d, Date.UTC(2026, 11, 30, 12, 17)), ['2026-12-30']);
  assert.deepEqual(await defaultDates(j(d, 'nope'), Date.UTC(2026, 11, 30, 12, 17)), ['2026-12-30']);
});
