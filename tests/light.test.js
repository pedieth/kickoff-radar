// 2026-12-05: phones no longer download Polymarket's full event JSON.
// Trades boot reads one small cached slug list; Today reads slim events + 1X2 markets for the chosen day only.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { json } from './helpers/fake-dom.js';
import { keyset, moneyline, mainEvent, sideEvent, futures } from './helpers/gamma.js';

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

let n = 0;
const freshApi = () => import(`../docs/js/api.js?light=${++n}`);
const memStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) }; };

const NOW = Date.now();
const KO = NOW + 3 * 3600e3;
const GAMMA = [
  mainEvent({ id: 70, slug: 'epl-ars-che-2026-12-05', home: 'Arsenal', away: 'Chelsea', kickoff: KO, vol: 300 }),
  sideEvent({ id: 71, slug: 'epl-ars-che-2026-12-05', home: 'Arsenal', away: 'Chelsea', kickoff: KO, gameId: 70, vol: 9000 }),
  mainEvent({ id: 72, slug: 'lal-bar-cel-2026-12-05', home: 'Barcelona', away: 'Celta', kickoff: KO + 3600e3, vol: 5, prices: [0.7, 0.2, 0.1] }),
  ...futures(5, { vol: 4000 }),
];

const worker = async () => (await import('../docs/_worker.js')).default;
const ctx = { waitUntil() {} };
// the worker runs here with a no-op edge cache
globalThis.caches = { default: { match: async () => undefined, put: async () => {} } };

function upstream(urls) {
  return async (url) => {
    const u = String(url);
    urls.push(u);
    if (u.includes('/events/keyset')) return keyset(GAMMA, u);
    if (u.includes('gamma-api.polymarket.com/markets')) return moneyline(GAMMA, u);
    if (u.includes('gamma-api.polymarket.com/sports')) return json([{ sport: 'epl', tags: '1,100350' }, { sport: 'nba', tags: '1,745' }]);
    return json({}, 404);
  };
}

test('Trades boot uses the slug list, asks gamma for no markets, and caches it', async () => {
  const urls = [];
  globalThis.fetch = async (url) => {
    const u = String(url);
    urls.push(u);
    if (u.endsWith('/api/slugs')) return json({ t: 1, leagues: ['epl'], known: ['epl-top-scorer'] });
    return json({}, 404);
  };
  const api = await freshApi();
  const storage = memStorage();
  const a = await api.fetchSlugs(storage);
  assert.ok(a.leagues.has('epl') && a.known.has('epl-top-scorer'));
  assert.equal(urls.length, 1);
  const b = await api.fetchSlugs(storage);
  assert.ok(b.known.has('epl-top-scorer'));
  assert.equal(urls.length, 1, 'second open reads localStorage');
});

test('Trades boot falls back to gamma without markets when the worker is down', async () => {
  const urls = [];
  const up = upstream(urls);
  globalThis.fetch = async (url) => (String(url).includes('/api/') ? json({}, 503) : up(url));
  const api = await freshApi();
  const s = await api.fetchSlugs(memStorage());
  assert.ok(s.leagues.has('epl') && !s.leagues.has('nba'));
  assert.ok(s.known.has('future-0'));
  const ev = urls.filter((u) => u.includes('/events/keyset'));
  assert.ok(ev.length >= 1 && ev.every((u) => /include_markets=false/.test(u)), 'never the full event JSON');
});

test('a failed slug boot is not cached', async () => {
  globalThis.fetch = async () => json({}, 503);
  const api = await freshApi();
  const storage = memStorage();
  await assert.rejects(api.fetchSlugs(storage));
  assert.equal(storage.getItem('kr:slugs:v1'), null);
});

test('worker /api/slugs matches the direct fallback', async () => {
  globalThis.fetch = upstream([]);
  const w = await worker();
  const r = await w.fetch(new Request('https://kickoff-radar.pages.dev/api/slugs'), {}, ctx);
  assert.equal(r.status, 200);
  const d = await r.json();
  assert.deepEqual(d.leagues, ['epl']);
  assert.ok(d.known.includes('epl-ars-che-2026-12-05') && d.known.includes('future-1'));
});

test('fetchGames gives the same events through the worker and straight from gamma', async () => {
  const from = NOW - 6 * 3600e3, to = NOW + 20 * 3600e3;
  const w = await worker();
  const up = upstream([]);
  // through the worker: app requests to /api/ are answered by the real _worker.js
  const app = async (url) => {
    const u = String(url);
    if (u.startsWith('https://kickoff-radar.pages.dev/api/')) return w.fetch(new Request(u), {}, ctx);
    return up(url);
  };
  // the worker's own upstream calls go to gamma, the app's go to the worker
  globalThis.fetch = async (url) => (String(url).includes('gamma-api') ? up(url) : app(url));
  const viaWorker = await (await freshApi()).fetchGames(from, to);
  const direct = upstream([]);
  globalThis.fetch = async (url) => (String(url).includes('/api/') ? json({}, 503) : direct(url));
  const viaGamma = await (await freshApi()).fetchGames(from, to);
  const norm = (l) => l.map((e) => JSON.stringify(e)).sort();
  assert.deepEqual(norm(viaWorker), norm(viaGamma));
  const main = viaGamma.find((e) => e.id === '70');
  assert.equal(main.markets.length, 3, '1X2 markets attached to the main event');
  assert.ok(viaGamma.find((e) => e.id === '71').markets.length === 0, 'side events carry no markets');
  assert.ok(!JSON.stringify(viaGamma).includes('description'), 'no market descriptions');
});

test('Today prices still come from the 1X2 event (B1) with slim events', async () => {
  const lib = await import('../docs/js/lib.js');
  globalThis.fetch = async (url) => (String(url).includes('/api/') ? json({}, 503) : upstream([])(url));
  const ev = await (await freshApi()).fetchGames(NOW - 6 * 3600e3, NOW + 20 * 3600e3);
  const ms = lib.groupMatches(ev, NOW, { backH: 7, aheadH: 21 });
  const ars = ms.find((m) => m.slug === 'epl-ars-che-2026-12-05');
  assert.deepEqual(ars.outcomes.map((o) => o.price), [0.55, 0.25, 0.2]);
  assert.equal(ars.vol24, 9300, 'siblings still add their volume');
});

test('worker refuses odd windows, offsets and relay paths', async () => {
  globalThis.fetch = async () => { throw new Error('should not reach upstream'); };
  const w = await worker();
  const H = 3600e3;
  const base = Math.floor(Date.now() / H) * H;
  const get = (p) => w.fetch(new Request(`https://kickoff-radar.pages.dev${p}`), {}, ctx);
  for (const p of [
    `/api/events?from=${base + 1}&to=${base + H}`,
    `/api/events?from=${base}&to=${base + 50 * H}`,
    `/api/events?from=${base + 500 * H}&to=${base + 510 * H}`,
    `/api/moneyline?from=${base}&to=${base + H}&offset=150`,
    '/api/scores?date=2026-12-05',
  ]) assert.equal((await get(p)).status, 400, p);
  for (const p of ['/pm/gamma/markets', '/pm/data/v2/activity?user=0x1', '/pm/gamma/events/keyset/../../markets', '/api/nope']) assert.equal((await get(p)).status, 404, p);
  const m = await get('/.well-known/farcaster.json');
  assert.equal((await m.json()).miniapp.homeUrl, 'https://kickoff-radar.pages.dev/');
});

test('Today fetches markets for the chosen day only and rests when nothing is live', () => {
  const today = readFileSync(new URL('../docs/js/today.js', import.meta.url), 'utf8');
  assert.match(today, /fetchGames\(from, to\)/);
  assert.doesNotMatch(today, /fetchSoccerEventsInWindow/);
  assert.match(today, /QUIET_MS = 5 \* 60_000/);
  assert.match(today, /if \(!busy\(\) && st\.lastLoad && Date\.now\(\) - st\.lastLoad < QUIET_MS\) return;/);
  assert.match(today, /if \(st\.pmDay !== day\)/, 'never pairs one day with another day\'s prices');
});
