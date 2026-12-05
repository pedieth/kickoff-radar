// The real Today tab (today.js) on a fake DOM with mocked ESPN and Gamma. Regression tests for B1, B2, B7, B8.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { el, installGlobals, settle, json } from './helpers/fake-dom.js';
import { keyset, moneyline, mainEvent, sideEvent, futures } from './helpers/gamma.js';
import { localDayStart } from '../docs/js/today-lib.js';

before(() => installGlobals());

const NOW = Date.now();
const TODAY_KO = localDayStart(NOW, 0) + 22 * 3600e3;
const TOMORROW_KO = localDayStart(NOW, 1) + 15 * 3600e3;
const FINISHED_KO = localDayStart(NOW, 0) + 60e3;

const espnEvent = (id, home, away, kickoff, state = 'pre') => ({
  id: String(id), uid: `s:600~l:725~e:${id}`, date: new Date(kickoff).toISOString(),
  status: { type: { state, name: state === 'post' ? 'STATUS_FULL_TIME' : 'STATUS_SCHEDULED', shortDetail: state === 'post' ? 'FT' : '' } },
  competitions: [{ competitors: [
    { homeAway: 'home', score: '1', team: { id: `${id}1`, displayName: home, shortDisplayName: home } },
    { homeAway: 'away', score: '0', team: { id: `${id}2`, displayName: away, shortDisplayName: away } },
  ] }],
});
const ESPN = [
  espnEvent(501, 'FC Emmen', 'FC Utrecht', TODAY_KO),
  espnEvent(502, 'Tomorrow Town', 'Later United', TOMORROW_KO),
  espnEvent(503, 'Early Rovers', 'Done Athletic', FINISHED_KO, 'post'),
];

// the Emmen 1X2 event is quiet and sorts below 100 busier events; its "More Markets" sibling is busy
const GAMMA = [
  sideEvent({ id: 61, slug: 'ned2-emm-utr-2026-12-03', home: 'FC Emmen', away: 'FC Utrecht', kickoff: TODAY_KO, gameId: 60, vol: 40000 }),
  ...futures(99, { vol: 900 }),
  mainEvent({ id: 60, slug: 'ned2-emm-utr-2026-12-03', home: 'FC Emmen', away: 'FC Utrecht', kickoff: TODAY_KO, vol: 120 }),
];

function setup({ gate } = {}) {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('espn.com') && u.includes('/scoreboard')) { if (gate) await gate; return json({ events: ESPN }); }
    if (u.includes('espn.com') && u.includes('/summary')) return json({});
    if (u.includes('pages.dev/api/')) return json({}, 503); // worker down: the app goes straight to gamma and ESPN
    if (u.includes('/events/keyset')) return keyset(GAMMA, u);
    if (u.includes('gamma-api.polymarket.com/markets')) return moneyline(GAMMA, u);
    if (u.includes('/v2/trades')) return json({ data: [], pagination: {} });
    return json({}, 404);
  };
  const btn = (day) => el({ dataset: { day: String(day) } });
  const days = [btn(0), btn(1)];
  const root = el({ all: { '.day-seg button': days } });
  return { root, days, list: root.querySelector('#today-list'), status: root.querySelector('#today-status') };
}

let n = 0;
async function openToday(opts) {
  const mod = await import(`../docs/js/today.js?case=${++n}`);
  const dom = setup(opts);
  mod.initToday({ root: dom.root, tradeRow: () => '', observeRows: () => {}, castTrade: () => {}, getMin: () => 1000 });
  return { mod, ...dom };
}

test('B1+B2: Today shows the 1X2 price for a quiet match, never its side-market price', async () => {
  const { mod, list } = await openToday();
  mod.showToday();
  await settle();
  assert.match(list.innerHTML, /FC Emmen/);
  assert.match(list.innerHTML, /<b>55%<\/b>/, '1X2 home price shown');
  assert.doesNotMatch(list.innerHTML, /<b>91%<\/b>|<b>9%<\/b>/, 'spread price never shown as the match');
});

test('B7: switching day during a load shows the new day', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const { mod, days, list } = await openToday({ gate });
  mod.showToday();
  await settle(2);
  await days[1].fire('click');
  release();
  await settle();
  assert.match(list.innerHTML, /Tomorrow Town/);
  assert.doesNotMatch(list.innerHTML, /FC Emmen/);
});

test('B8: a finished, open match rebuilds its details after the $ filter changes', async () => {
  const { mod, list, root } = await openToday();
  mod.showToday();
  await settle();
  assert.match(list.innerHTML, /Early Rovers/);
  const match = el({ dataset: { id: '503' } });
  const head = el({ closest: (s) => (s === '.match' ? match : null) });
  await list.fire('click', { target: { closest: (s) => (s === '.m-head, .m-mkt' ? head : null) } });
  await settle();
  mod.onMinChange();
  await settle();
  assert.doesNotMatch(list.innerHTML, /Loading match details/);
  assert.ok(root.hidden === false);
});
