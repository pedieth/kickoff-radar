// Regression tests for the 2026-12-03 audit (B1-B6, B10, smoke). Each one failed on the code before the fix.
// Namespace imports, so a helper missing on old code fails its own test instead of the whole file.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as lib from '../docs/js/lib.js';
import * as todayLib from '../docs/js/today-lib.js';
import { json } from './helpers/fake-dom.js';
import { keyset, mainEvent, sideEvent, futures } from './helpers/gamma.js';

const realFetch = globalThis.fetch;
const realNow = Date.now;
afterEach(() => { globalThis.fetch = realFetch; Date.now = realNow; });

// a fresh copy of api.js per test, so relay state never leaks between tests
let n = 0;
const freshApi = () => import(`../docs/js/api.js?case=${++n}`);

const NOW = Date.UTC(2026, 11, 3, 12);
const KO = NOW + 6 * 3600e3;

/* ---------- B1: side markets are never a match price ---------- */

test('B1: a game with only side markets (spread, exact score) is not a priced match', () => {
  const evs = [
    sideEvent({ id: 21, slug: 'ned2-emm-utr2-2026-12-03', home: 'FC Emmen', away: 'Jong FC Utrecht', kickoff: KO, gameId: 7 }),
    sideEvent({ id: 22, slug: 'ned2-emm-utr2-2026-12-03', home: 'FC Emmen', away: 'Jong FC Utrecht', kickoff: KO, gameId: 7, kind: 'exact-score' }),
  ];
  assert.deepEqual(lib.groupMatches(evs, NOW, { backH: 30, aheadH: 60 }), []);
  for (const e of evs) assert.deepEqual(lib.matchOutcomes(e), [], `${e.slug} has no moneyline`);
});

test('B1: the 1X2 event is the price even when a side market has more volume', () => {
  const main = mainEvent({ id: 30, slug: 'uru1-liv-pen-2026-12-03', home: 'Liverpool', away: 'Penarol', kickoff: KO, vol: 50 });
  const side = sideEvent({ id: 31, slug: 'uru1-liv-pen-2026-12-03', home: 'Liverpool', away: 'Penarol', kickoff: KO, gameId: 30, kind: 'exact-score', vol: 90000 });
  const [m, ...rest] = lib.groupMatches([side, main], NOW);
  assert.equal(rest.length, 0);
  assert.equal(m.id, '30');
  assert.deepEqual(m.outcomes.map((o) => o.price), [0.55, 0.25, 0.2]);
});

test('B1: Yes/No outcomes never map to home / away', () => {
  const o = todayLib.orientOutcomes([{ label: 'Yes', price: 0.14 }, { label: 'No', price: 0.86 }], 'Liverpool', 'Peñarol');
  assert.equal(o.home, null);
  assert.equal(o.away, null);
  assert.equal(todayLib.impliedShares(o), null);
});

/* ---------- B2: paging covers the kickoff window, not the busiest events ---------- */

test('B2: window fetch keeps paging past low-volume events and stays inside the window', async () => {
  Date.now = () => NOW;
  const from = NOW - 30 * 3600e3, to = NOW + 60 * 3600e3;
  const quiet = Array.from({ length: 250 }, (_, i) => mainEvent({ id: 1000 + i, slug: `l-a${i}-b${i}-2026-12-04`, home: `A${i}`, away: `B${i}`, kickoff: from + (i + 1) * 1200e3, vol: i % 3 }));
  const outside = mainEvent({ id: 9, slug: 'l-x-y-2026-12-20', home: 'X', away: 'Y', kickoff: NOW + 400 * 3600e3, vol: 99999 });
  const urls = [];
  globalThis.fetch = async (url) => { urls.push(String(url)); return keyset([...futures(150, { vol: 5000 }), ...quiet, outside], String(url)); };
  const api = await freshApi();
  const got = await api.fetchSoccerEventsInWindow(from, to);
  const ids = new Set(got.map((e) => e.id));
  assert.equal(got.length, ids.size, 'no duplicates across slices');
  assert.ok(quiet.every((e) => ids.has(e.id)), 'every quiet 1X2 event in the window is fetched');
  assert.ok(!ids.has('9') && !ids.has('f0'), 'nothing outside the window');
  assert.ok(urls.every((u) => /end_date_min=/.test(u) && /end_date_max=/.test(u)));
  assert.ok(urls.length <= 12, `bounded request count (${urls.length})`);
});

/* ---------- B3: the trade feed is never a cached CDN copy ---------- */

test('B3: trade requests carry a cache-buster that changes every 30 s', async () => {
  const urls = [];
  globalThis.fetch = async (url) => { urls.push(String(url)); return json({ data: [] }); };
  const api = await freshApi();
  const t0 = 30000 * 60000000 + 1000;
  Date.now = () => t0; await api.fetchBigTrades(1000);
  Date.now = () => t0 + 5000; await api.fetchBigTrades(1000);
  Date.now = () => t0 + 31000; await api.fetchBigTrades(1000);
  Date.now = () => t0 + 31000; await api.fetchEventTrades('1', { maxPages: 1 });
  const bust = urls.map((u) => new URL(u).searchParams.get('_'));
  assert.ok(bust.every(Boolean), 'every trade URL has _=');
  assert.equal(bust[0], bust[1], 'same bucket within 30 s');
  assert.notEqual(bust[1], bust[2], 'new bucket after 30 s');
});

/* ---------- B4: the relay is a fallback, not a trap ---------- */

const DIRECT = 'https://data-api.polymarket.com/v2/positions?user=0x1';
const isRelay = (u) => String(u).startsWith('https://kickoff-radar.pedieth.workers.dev/pm/');

test('B4: a 429 from the relay sends the next request direct again', async () => {
  const calls = [];
  let directFails = 1;
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    if (isRelay(url)) return json({}, 429);
    if (directFails-- > 0) throw new TypeError('Failed to fetch');
    return json({ data: [1] });
  };
  const api = await freshApi();
  await assert.rejects(api.getJson(DIRECT, { retries: 0 }), /429/);
  assert.deepEqual(await api.getJson(DIRECT, { retries: 0 }), { data: [1] });
  assert.equal(calls.at(-1), DIRECT);
});

test('B4: a timeout does not move the session to the relay', async () => {
  const calls = [];
  let first = true;
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    if (first) { first = false; throw Object.assign(new Error('aborted'), { name: 'AbortError' }); }
    return json({ ok: 1 });
  };
  const api = await freshApi();
  await assert.rejects(api.getJson(DIRECT, { retries: 0 }));
  await api.getJson(DIRECT, { retries: 0 });
  assert.ok(!calls.some(isRelay), 'relay never used');
});

test('B4: after a network error the relay is used for a cooldown, then direct is retried', async () => {
  const calls = [];
  let directFails = 1;
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    if (!isRelay(url) && directFails-- > 0) throw new TypeError('Failed to fetch');
    return json({ ok: 1 });
  };
  const api = await freshApi();
  const t0 = realNow();
  Date.now = () => t0;
  await api.getJson(DIRECT);
  assert.ok(isRelay(calls.at(-1)), 'falls back on a network error');
  calls.length = 0;
  await api.getJson(DIRECT);
  assert.deepEqual(calls.map(isRelay), [true], 'stays on the relay during the cooldown');
  calls.length = 0;
  Date.now = () => t0 + 6 * 60e3;
  await api.getJson(DIRECT);
  assert.deepEqual(calls, [DIRECT], 'direct again after the cooldown');
});

/* ---------- B5: a failed boot is retried ---------- */

test('B5: onceOk retries after a failure and caches a success', async () => {
  assert.equal(typeof lib.onceOk, 'function');
  let calls = 0;
  const boot = lib.onceOk(async () => { calls++; if (calls === 1) throw new Error('429'); return 'ok'; });
  await assert.rejects(boot(), /429/);
  assert.equal(await boot(), 'ok');
  assert.equal(await boot(), 'ok');
  assert.equal(calls, 2);
});

/* ---------- B6: every sibling joins its game ---------- */

test('B6: total-corners (no gameId) and first-to-score merge into their game', () => {
  const main = mainEvent({ id: 40, slug: 'epl-tot-ful-2026-12-03', home: 'Tottenham', away: 'Fulham', kickoff: KO, vol: 1000 });
  const corners = { ...sideEvent({ id: 41, slug: 'epl-tot-ful-2026-12-03', home: 'Tottenham', away: 'Fulham', kickoff: KO, vol: 300, kind: 'total-corners' }), gameId: undefined };
  const fts = sideEvent({ id: 42, slug: 'epl-tot-ful-2026-12-03', home: 'Tottenham', away: 'Fulham', kickoff: KO, vol: 200, kind: 'first-to-score', gameId: 40 });
  const out = lib.groupMatches([corners, main, fts], NOW);
  assert.equal(out.length, 1);
  assert.equal(out[0].vol24, 1500);
  assert.deepEqual(out[0].eventIds.sort(), ['40', '41', '42']);
  assert.equal(out[0].slug, 'epl-tot-ful-2026-12-03');
});

/* ---------- B10: the worker relays only the app's endpoints ---------- */

test('B10: the worker relay refuses paths the app does not use', async () => {
  const up = [];
  globalThis.fetch = async (url) => { up.push(String(url)); return json({ ok: 1 }); };
  const worker = (await import('../worker/index.js')).default;
  const get = (p) => worker.fetch(new Request(`https://kickoff-radar.pedieth.workers.dev${p}`));
  for (const p of ['/pm/data/v2/activity?user=0x1', '/pm/gamma/markets', '/pm/data/v1/positions', '/pm/gamma/events/keyset/../../markets']) {
    const r = await get(p);
    assert.equal(r.status, 404, p);
  }
  assert.equal(up.length, 0, 'nothing reached polymarket');
  for (const [p, want] of [
    ['/pm/data/v2/trades?limit=1', 'https://data-api.polymarket.com/v2/trades?limit=1'],
    ['/pm/data/v2/positions?user=0x1', 'https://data-api.polymarket.com/v2/positions?user=0x1'],
    ['/pm/gamma/sports', 'https://gamma-api.polymarket.com/sports'],
    ['/pm/gamma/events/keyset?tag_slug=soccer', 'https://gamma-api.polymarket.com/events/keyset?tag_slug=soccer'],
  ]) {
    const r = await get(p);
    assert.equal(r.status, 200, p);
    assert.equal(up.at(-1), want);
  }
});

/* ---------- smoke script: a 429 on a wallet lookup doesn't crash the run ---------- */

test('smoke.mjs survives rate-limited wallet lookups', () => {
  const mock = new URL('./helpers/smoke-mock.js', import.meta.url).href;
  const script = fileURLToPath(new URL('../scripts/smoke.mjs', import.meta.url));
  const r = spawnSync(process.execPath, ['--import', mock, script], { encoding: 'utf8', timeout: 30000 });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /record unavailable/);
});

/* ---------- guard: one version per module, so the browser never loads two copies ---------- */

test('every module is imported with a single cache-buster version', async () => {
  const { readFileSync, readdirSync } = await import('node:fs');
  const dir = new URL('../docs/js/', import.meta.url);
  const seen = new Map();
  const files = readdirSync(dir).filter((f) => f.endsWith('.js')).map((f) => readFileSync(new URL(f, dir), 'utf8'));
  files.push(readFileSync(new URL('../docs/index.html', import.meta.url), 'utf8'));
  for (const src of files) {
    for (const [, mod, v] of src.matchAll(/['"](?:\.\/|js\/)([\w-]+\.js)\?v=(\d+)['"]/g)) {
      if (!seen.has(mod)) seen.set(mod, new Set());
      seen.get(mod).add(v);
    }
  }
  for (const [mod, vs] of seen) assert.equal(vs.size, 1, `${mod} imported as ${[...vs].join(', ')}`);
});
