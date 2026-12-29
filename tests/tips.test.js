// /tips pages, sitemap, robots, share image and IndexNow (2026-12-27). Run: npm test
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { comboDay } from '../docs/js/combo-lib.js';
import { validDate, renderDay, renderSitemap, tierRecord, INDEXNOW_KEY, GUIDES } from '../docs/js/tips-pages.js';
import { shareSvg, writeShareImage } from '../scripts/share-image.mjs';
import { payload, ping } from '../scripts/indexnow.mjs';

// a fixed clock well after Day 1, so these tests never depend on the real date (the Action runs them before publishing)
const FIXED_NOW = Date.parse('2027-01-20T12:00:00Z');
Date.now = () => FIXED_NOW;

const realFetch = globalThis.fetch;
const realCaches = globalThis.caches;
afterEach(() => { globalThis.fetch = realFetch; globalThis.caches = realCaches; });

// the retired 2026-12-27 trial combo, kept as a fixture (re-dated per test)
const DAY = JSON.parse(readFileSync(new URL('./fixtures/combo-day.json', import.meta.url), 'utf8'));
const TODAY = comboDay(Date.now()).id;
const shift = (id, n) => new Date(Date.parse(`${id}T00:00:00Z`) + n * 86400e3).toISOString().slice(0, 10);
const YDAY = shift(TODAY, -1);
const OLD = shift(TODAY, -10);

// a graded past day and an ungraded current day, both built from the committed fixture
const graded = (id) => ({ ...DAY, date: id, label: undefined, tiers: DAY.tiers.map((t, i) => ({ ...t, result: i === 0 ? 'won' : 'lost', legs: t.legs.map((l, j) => ({ ...l, result: i === 0 || j ? 'won' : 'lost', score: '2-1' })) })) });
const FILES = {
  [`${TODAY}.json`]: { ...DAY, date: TODAY, label: undefined },
  [`${YDAY}.json`]: graded(YDAY),
  [`${OLD}.json`]: graded(OLD),
};
const INDEX = {
  v: 1, updatedAt: Date.now(),
  record: { last30: { days: 2, legs: 22, legsWon: 18, combos: 8, combosWon: 2, legRate: 18 / 22, comboRate: 0.25 }, all: { days: 2, legs: 22, legsWon: 18, combos: 8, combosWon: 2, legRate: 18 / 22, comboRate: 0.25 } },
  days: [TODAY, YDAY, OLD].map((date) => ({ date, tiers: FILES[`${date}.json`].tiers.map((t) => ({ id: t.id, name: t.name, total: t.total, legs: t.legs.length, won: t.legs.filter((l) => l.result === 'won').length, lost: t.legs.filter((l) => l.result === 'lost').length, result: t.result })) })),
};
FILES['index.json'] = INDEX;

function setup({ files = FILES, fail = false } = {}) {
  const urls = [];
  const store = new Map();
  const puts = [];
  globalThis.caches = { default: { match: async (k) => store.get(k.url)?.clone(), put: async (k, r) => { puts.push(k.url); store.set(k.url, r); } } };
  globalThis.fetch = async (u) => {
    urls.push(String(u));
    if (fail) throw new Error('down');
    const name = String(u).split('/').pop().replace(/\?.*$/, '');
    if (name.endsWith('.png')) return name === `${TODAY}.png` ? new Response(new Uint8Array([137, 80, 78, 71])) : new Response('no', { status: 404 });
    return files[name] ? new Response(JSON.stringify(files[name])) : new Response('404: Not Found', { status: 404 });
  };
  return { urls, puts, store };
}
const env = { ASSETS: { fetch: async (r) => new Response(`asset ${new URL(r.url).pathname}`, { headers: { 'content-type': 'image/png' } }) } };
const waits = [];
const ctx = { waitUntil(p) { waits.push(p); } };
const worker = async () => (await import('../docs/_worker.js')).default;
const get = async (path, method = 'GET') => {
  const w = await worker();
  const r = await w.fetch(new Request(`https://kickoff-radar.pages.dev${path}`, { method }), env, ctx);
  await Promise.all(waits.splice(0));
  return r;
};
const title = (h) => (h.match(/<title>([^<]*)<\/title>/) || [])[1];
const canonical = (h) => (h.match(/<link rel="canonical" href="([^"]+)"/) || [])[1];

test('validDate accepts real dates only', () => {
  assert.ok(validDate('2026-12-27'));
  for (const d of ['2026-02-30', '2026-13-01', '26-12-27', '2026-12-27x', '', null]) assert.equal(validDate(d), false, String(d));
});

test('/tips/YYYY-MM-DD renders the day: title, meta, h1, picks, canonical, OG, JSON-LD', async () => {
  const { urls } = setup();
  const r = await get(`/tips/${TODAY}`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /text\/html/);
  assert.match(r.headers.get('cache-control'), /max-age=600/);
  const h = await r.text();
  assert.match(title(h), /^Football accumulator tips for \w{3} \d{1,2} \w{3} \d{4}: 4 combos, odds 1\.43 to 6\.40$/);
  assert.equal(canonical(h), `https://kickoff-radar.pages.dev/tips/${TODAY}`);
  assert.match(h, /<meta name="description" content="[^"]{40,160}">/);
  assert.match(h, /<h1 class="tp-h1">Football accumulator tips/);
  assert.equal((h.match(/<h1/g) || []).length, 1, 'one h1');
  assert.match(h, /Sampdoria <i>v<\/i> Hellas Verona/);
  assert.match(h, /Both teams to score: yes/);
  assert.match(h, /Italian Serie B/);
  assert.match(h, /\d{2}:\d{2} UTC/);
  assert.match(h, /Total odds<\/small><b>6\.40/);
  assert.match(h, /Chance<\/small><b>68%/);
  assert.match(h, new RegExp(`property="og:image" content="https://kickoff-radar.pages.dev/tips/img/${TODAY}.png"`));
  assert.match(h, /name="twitter:card" content="summary_large_image"/);
  assert.match(h, /href="\/#combo"/);
  assert.match(h, new RegExp(`rel="prev" href="/tips/${YDAY}"`));
  assert.match(h, /18\+/);
  assert.doesNotMatch(h, /—/, 'no em dashes');
  assert.doesNotMatch(h, /href="[^"]*(bet365|williamhill|betfair|draftkings|affiliate|[?&]ref=)/i, 'no sportsbook or affiliate links');
  const ld = JSON.parse(h.match(/<script type="application\/ld\+json">([^<]+)<\/script>/)[1]);
  const types = ld['@graph'].map((x) => x['@type']);
  assert.ok(types.includes('WebPage'));
  const ev = ld['@graph'].find((x) => x['@type'] === 'SportsEvent');
  assert.ok(ev && ev.homeTeam.name && ev.awayTeam.name && !Number.isNaN(Date.parse(ev.startDate)));
  assert.ok(urls.length <= 2, `at most 2 upstream fetches, got ${urls.length}`);
});

test('past days show results, ticks and the running hit rate', async () => {
  setup();
  const h = await (await get(`/tips/${YDAY}`)).text();
  assert.match(h, /✓ Won/);
  assert.match(h, /✗ Lost/);
  assert.match(h, /FT 2-1/);
  assert.match(h, /Running record:<\/b> 82% of legs hit \(18\/22\)/);
  assert.match(h, /<meta name="description" content="Results for/);
  assert.match(h, new RegExp(`rel="next" href="/tips/${TODAY}"`));
  assert.match(h, new RegExp(`rel="prev" href="/tips/${OLD}"`));
});

test('/tips/today renders today with a canonical to the dated page', async () => {
  setup();
  const r = await get('/tips/today');
  assert.equal(r.status, 200);
  const h = await r.text();
  assert.equal(canonical(h), `https://kickoff-radar.pages.dev/tips/${TODAY}`);
  assert.match(title(h), /^Football accumulator tips for/);
  assert.doesNotMatch(h, /noindex/);
});

test('/tips/today before the file lands: 200, noindex, links to the latest day', async () => {
  const files = { ...FILES };
  delete files[`${TODAY}.json`];
  setup({ files: { ...files, 'index.json': { ...INDEX, days: INDEX.days.slice(1) } } });
  const r = await get('/tips/today');
  assert.equal(r.status, 200);
  const h = await r.text();
  assert.match(h, /name="robots" content="noindex"/);
  assert.match(h, new RegExp(`href="/tips/${YDAY}"`));
});

test('bad or unknown dates are 404 without fetching (malformed) or after one lookup (missing)', async () => {
  const { urls } = setup();
  for (const p of ['/tips/2026-13-01', '/tips/2026-02-30', '/tips/1999-01-01', `/tips/${shift(TODAY, 3)}`, '/tips/nope', '/tips/img/2026-99-01.png']) {
    const r = await get(p);
    assert.equal(r.status, 404, p);
    assert.match(await r.text(), /noindex/);
  }
  assert.equal(urls.length, 0, 'malformed and future dates never go upstream');
  const r = await get(`/tips/${shift(TODAY, -5)}`);
  assert.equal(r.status, 404);
  assert.ok(urls.length <= 2);
});

test('an upstream outage on a listed day is a 503, not a cached 404', async () => {
  const files = { ...FILES };
  delete files[`${OLD}.json`];
  const { puts } = setup({ files });
  const r = await get(`/tips/${OLD}`);
  assert.equal(r.status, 503);
  assert.equal(puts.length, 0);
});

test('tips pages are edge-cached: a second request makes no upstream fetch', async () => {
  for (const p of [`/tips/${TODAY}`, `/tips/${OLD}`, '/tips/today', '/tips/record', '/sitemap.xml', '/tips/both-teams-to-score']) {
    const { urls, puts } = setup();
    const a = await get(p);
    assert.equal(a.status, 200, p);
    const n = urls.length;
    assert.ok(n >= 1 && n <= 2, `${p}: ${n} fetches`);
    assert.equal(puts.length, 1, `${p} cached`);
    const b = await get(p);
    assert.equal(b.status, 200);
    assert.equal(urls.length, n, `${p} served from cache`);
    assert.equal(await a.text(), await b.text());
  }
});

test('old days cache for hours, recent days for 10 minutes', async () => {
  setup();
  assert.match((await get(`/tips/${OLD}`)).headers.get('cache-control'), /max-age=21600/);
  assert.match((await get(`/tips/${YDAY}`)).headers.get('cache-control'), /max-age=600/);
});

test('/tips/record shows hit rates by tier and every day', async () => {
  const { urls } = setup();
  const r = await get('/tips/record');
  assert.equal(r.status, 200);
  const h = await r.text();
  assert.match(title(h), /track record/i);
  assert.equal(canonical(h), 'https://kickoff-radar.pages.dev/tips/record');
  assert.match(h, /Last 30 days:<\/b> 82%/);
  for (const n of ['Double', 'Medium', 'Hard', 'Extreme']) assert.match(h, new RegExp(`${n}<small>`));
  for (const d of [TODAY, YDAY, OLD]) assert.match(h, new RegExp(`href="/tips/${d}"`));
  assert.match(h, /github\.com\/pedieth\/kickoff-radar/);
  assert.equal(urls.length, 1);
  const tr = tierRecord(INDEX);
  assert.equal(tr[0].combos, 2);
  assert.equal(tr[0].comboRate, 1);
  assert.equal(tr[1].comboRate, 0);
});

test('guides render, link to today and list matching picks', async () => {
  setup();
  for (const g of GUIDES) {
    const r = await get(`/tips/${g.slug}`);
    assert.equal(r.status, 200, g.slug);
    const h = await r.text();
    assert.equal(canonical(h), `https://kickoff-radar.pages.dev/tips/${g.slug}`);
    assert.match(h, /href="\/tips\/today"/);
    assert.match(h, /"@type":"Article"/);
    assert.doesNotMatch(h, /—/);
  }
  const btts = await (await get('/tips/both-teams-to-score')).text();
  assert.match(btts, /Crystal Palace <i>v<\/i> Arsenal/);
  const tennis = await (await get('/tips/tennis-favourites')).text();
  assert.match(tennis, /No pick of this kind/);
});

test('sitemap lists home, record, guides and every dated page; robots points to it', async () => {
  setup();
  const s = await get('/sitemap.xml');
  assert.equal(s.status, 200);
  assert.match(s.headers.get('content-type'), /application\/xml/);
  const x = await s.text();
  assert.match(x, /^<\?xml/);
  for (const u of ['/', '/tips/record', ...GUIDES.map((g) => `/tips/${g.slug}`), ...[TODAY, YDAY, OLD].map((d) => `/tips/${d}`)]) {
    assert.match(x, new RegExp(`<loc>https://kickoff-radar.pages.dev${u.replace(/\//g, '\\/')}</loc>`), u);
  }
  assert.doesNotMatch(x, /\/tips\/today/, 'only canonical URLs');
  const r = await get('/robots.txt');
  assert.equal(r.status, 200);
  const t = await r.text();
  assert.match(t, /User-agent: \*\nAllow: \//);
  assert.match(t, /Sitemap: https:\/\/kickoff-radar\.pages\.dev\/sitemap\.xml/);
  assert.equal(renderSitemap(null).includes('/tips/record'), true, 'works without index');
});

test('IndexNow key file is served; /tips redirects; HEAD works; POST is refused', async () => {
  setup();
  const k = await get(`/${INDEXNOW_KEY}.txt`);
  assert.equal(k.status, 200);
  assert.equal(await k.text(), INDEXNOW_KEY);
  const red = await get('/tips');
  assert.equal(red.status, 301);
  assert.match(red.headers.get('location'), /\/tips\/today$/);
  assert.equal((await get(`/tips/${TODAY}`, 'HEAD')).status, 200);
  assert.equal((await get('/tips/today', 'POST')).status, 405);
});

test('share image is proxied with caching, and falls back to the default card', async () => {
  const { urls, puts } = setup();
  const a = await get(`/tips/img/${TODAY}.png`);
  assert.equal(a.status, 200);
  assert.equal(a.headers.get('content-type'), 'image/png');
  assert.match(a.headers.get('cache-control'), /max-age=3600/);
  assert.equal(puts.length, 1);
  await get(`/tips/img/${TODAY}.png`);
  assert.equal(urls.length, 1, 'second hit from cache');
  assert.match(urls[0], /\.png\?c=5$/, 'raw fetch busts the edge copy of an earlier 404');
  assert.match(puts[0], /\/__c\/tipsimg\/v5\//);
  const b = await get(`/tips/img/${OLD}.png`);
  assert.equal(b.status, 200);
  assert.equal(await b.text(), 'asset /img/embed.png');
});

test('existing routes are unchanged: static assets and /api/combo still work', async () => {
  setup();
  assert.equal(await (await get('/')).text(), 'asset /');
  assert.equal(await (await get('/css/style.css')).text(), 'asset /css/style.css');
  const c = await get('/api/combo');
  assert.equal(c.status, 200);
  assert.equal((await c.json()).date, TODAY);
});

test('renderDay never throws on an empty tier', () => {
  const day = { ...DAY, tiers: DAY.tiers.map((t, i) => (i === 3 ? { ...t, legs: [], total: 1 } : t)) };
  const h = renderDay(day, null);
  assert.match(h, /No pair passed the Extreme checks that day/);
  const h2 = renderDay({ ...DAY, tiers: DAY.tiers.map((t, i) => (i === 0 ? { ...t, legs: [], total: 1 } : t)) }, null);
  assert.match(h2, /No picks fitted/);
  assert.match(h, /3 combos, odds 1\.43 to 6\.40/);
});

/* ---------- share image + IndexNow (GitHub Action steps) ---------- */

test('share image SVG has the four tiers, total odds and previous results', () => {
  const svg = shareSvg({ ...DAY, date: TODAY, label: undefined }, graded(YDAY), INDEX.record.last30);
  assert.match(svg, /^<svg[^>]+width="1200" height="630"/);
  for (const s of ['Double', 'Medium', 'Hard', 'Extreme', '1.43', '6.40', 'BTTS: yes', 'Tue 19 Jan 2027:', 'Day 23 · Wed 20 Jan 2027', '82% of legs hit (18/22)', '✓', '✗']) assert.ok(svg.includes(s), s);
  assert.doesNotMatch(svg, /—/);
  assert.doesNotThrow(() => shareSvg({ ...DAY, tiers: DAY.tiers.map((t) => ({ ...t, legs: [] })) }));
});

test('share image step is fail-safe: no renderer, no file, or a crash still exits 0', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'kr-img-'));
  writeFileSync(join(dir, `${TODAY}.json`), JSON.stringify({ ...DAY, date: TODAY }));
  // @resvg/resvg-js is not installed in the repo, so the real run must skip quietly
  const run = spawnSync(process.execPath, ['scripts/share-image.mjs', '--dir', dir], { cwd: new URL('..', import.meta.url), encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /share image/);
  const missing = spawnSync(process.execPath, ['scripts/share-image.mjs', '--dir', join(dir, 'nope'), '--date', '2026-01-01'], { cwd: new URL('..', import.meta.url), encoding: 'utf8' });
  assert.equal(missing.status, 0);
  writeFileSync(join(dir, '2026-01-02.json'), '{bad json');
  const bad = spawnSync(process.execPath, ['scripts/share-image.mjs', '--dir', dir, '--date', '2026-01-02'], { cwd: new URL('..', import.meta.url), encoding: 'utf8' });
  assert.equal(bad.status, 0);
  // with a renderer it writes YYYY-MM-DD.png next to the JSON
  const out = await writeShareImage({ dir, date: TODAY, render: async (svg) => Buffer.from(svg) });
  assert.ok(out.endsWith(`${TODAY}.png`) && existsSync(out));
});

test('IndexNow payload and ping are fail-safe', async () => {
  const p = payload('2027-01-20', '2027-01-19');
  assert.equal(p.host, 'kickoff-radar.pages.dev');
  assert.equal(p.key, INDEXNOW_KEY);
  assert.equal(p.keyLocation, `https://kickoff-radar.pages.dev/${INDEXNOW_KEY}.txt`);
  assert.deepEqual(p.urlList.slice(0, 2), ['https://kickoff-radar.pages.dev/tips/2027-01-20', 'https://kickoff-radar.pages.dev/tips/2027-01-19']);
  let sent;
  const status = await ping({ dir: new URL('../docs/data/combos', import.meta.url).pathname, date: '2026-12-29', fetchFn: async (u, o) => { sent = { u, body: JSON.parse(o.body) }; return { status: 202 }; } });
  assert.equal(status, 202);
  assert.equal(sent.u, 'https://api.indexnow.org/indexnow');
  assert.ok(!sent.body.urlList.some((u) => /2026-12-2[78]/.test(u)), 'retired days (12-27 trial, 12-28) are never pinged');
  // network down and a bad date: the CLI still exits 0 (no network in this run: a bogus date fails before fetching)
  const run = spawnSync(process.execPath, ['scripts/indexnow.mjs', '--date', 'nope'], { cwd: new URL('..', import.meta.url), encoding: 'utf8' });
  assert.equal(run.status, 0);
  assert.match(run.stdout, /indexnow skipped/);
});

test('daily Action: image and IndexNow steps can never fail the publish', () => {
  const y = readFileSync(new URL('../.github/workflows/combo.yml', import.meta.url), 'utf8');
  const step = (name) => y.slice(y.indexOf(`- name: ${name}`)).split(/\n {6}- /)[0];
  for (const name of ['share image', 'indexnow']) {
    const s = step(name);
    assert.match(s, /continue-on-error: true/, name);
    assert.match(s, /timeout-minutes: \d/, name);
    assert.match(s, /\|\| true/, name);
  }
  assert.ok(y.indexOf('- name: share image') < y.indexOf('- name: commit'), 'image is committed with the day');
  assert.ok(y.indexOf('- name: commit') < y.indexOf('- name: indexnow'), 'ping after publishing');
  assert.match(step('share image'), /--no-save/, 'package.json stays dependency-free');
  assert.match(step('indexnow'), /if: steps\.commit\.outputs\.new == '1'/, 'ping only when a new day was published');
  assert.match(step('commit'), /id: commit/);
  assert.ok((y.match(/- cron: /g) || []).length >= 3, 'backup schedules in case GitHub drops a run');
});

test('Combo tab links each day to its /tips page', async () => {
  const src = readFileSync(new URL('../docs/js/combo.js', import.meta.url), 'utf8');
  assert.match(src, /class="cb-page" href="\$\{esc\(tipsUrl\(date\)\)\}"/);
  const { tipsUrl } = await import('../docs/js/combo.js');
  assert.equal(tipsUrl('2026-12-27'), 'https://kickoff-radar.pages.dev/tips/2026-12-27');
  assert.equal(tipsUrl('2026-12-27"><x'), 'https://kickoff-radar.pages.dev/tips/2026-12-27');
});

test('a revised tier shows its revision note on the tips page', () => {
  const day = { ...DAY, tiers: DAY.tiers.map((t, i) => (i === 3 ? { ...t, revised: 'Extreme replaced 13:40 Tehran by owner request' } : t)) };
  assert.match(renderDay(day, null), /<p class="cb-rev muted small">Extreme replaced 13:40 Tehran by owner request<\/p>/);
  assert.doesNotMatch(renderDay(DAY, null), /cb-rev/);
});
