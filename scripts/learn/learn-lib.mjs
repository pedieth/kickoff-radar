// Weekly learning step for the Daily Combo: pure helpers (no fs, no fetch) so node --test can check them.
// Learns one small number per calibration cell (market key x odds band): how far realized hit rates sit from
// the probabilities we used, shrunk toward 0 with a prior worth PRIOR_N results and capped at LEARN_CAP.
// A new adjustment is adopted only if it beats the current one on the most recent held-out window.
import {
  TIERS, LEARN_BANDS, LEGS_PER_TIER, MIN_EV, LEARN_CAP, learnCell, loadLearned, learnedAdj, devig, sharpFromFd, fitXg,
  londonToUtc, comboDay, selectCombo, comboFormat, THREE_FROM,
  sportOf,
} from '../../docs/js/combo-lib.js';
import { marketsFromXg } from '../../docs/js/model.js';

export const PRIOR_N = 500;          // a cell needs ~500 results before its adjustment reaches half its raw size
export const HOLDOUT_DAYS = 120;     // most recent window the new adjustment must win on
export const MIN_CELL = 30;          // cells with fewer results are left at 0
const clampP = (p) => Math.max(0.01, Math.min(0.99, p));
const r4 = (x) => Math.round(x * 1e4) / 1e4;

/** Market type for reporting: 1X2:H, DC, OU:2.5:O, H1OU:0.5:O, BTTS:Y ... */
export const marketType = (key) => (key.startsWith('DC:') ? 'DC' : key);
/** Calibration band (pre-v7 per-leg odds bands, same ids as the tiers) of a leg's odds, or null. */
export const tierOf = (odds) => LEARN_BANDS.find((t) => odds >= t.lo - 1e-9 && odds <= t.hi + 1e-9)?.id || null;

/* ---------- data ---------- */

/** One football-data.co.uk row -> {id, lg, t, legs:[{key, odds, p, won}]} priced like production, or null. */
export function matchFromRow(r, lg) {
  if (!r.HomeTeam || r.FTHG === '' || r.FTHG == null) return null;
  const t = londonToUtc(r.Date, r.Time || '15:00');
  if (!t) return null;
  const sh = sharpFromFd(r);
  if (!sh.x12) return null;
  const n = (k) => { const v = Number(r[k]); return v > 1 ? v : NaN; };
  const b = [n('B365H'), n('B365D'), n('B365A')];
  if (b.some((x) => !Number.isFinite(x))) return null;
  const h = Number(r.FTHG), a = Number(r.FTAG);
  const fit = fitXg(sh.x12, sh.over25, 2.6);
  const mk = marketsFromXg(fit.lambda, fit.mu);
  const q = b.map((x) => 1 / x);
  const legs = [];
  const add = (key, odds, p, won) => { if (odds > 1 && Number.isFinite(p)) legs.push({ key, odds: Math.round(odds * 100) / 100, p, won: won ? 1 : 0 }); };
  add('1X2:H', b[0], mk.home, h > a); add('1X2:D', b[1], mk.draw, h === a); add('1X2:A', b[2], mk.away, a > h);
  add('DC:1X', 1 / (q[0] + q[1]), mk.dc1x, h >= a); add('DC:X2', 1 / (q[1] + q[2]), mk.dcx2, a >= h); add('DC:12', 1 / (q[0] + q[2]), mk.dc12, h !== a);
  const o = n('B365>2.5'), u = n('B365<2.5');
  if (Number.isFinite(o) && Number.isFinite(u)) { add('OU:2.5:O', o, mk.over['2.5'], h + a > 2.5); add('OU:2.5:U', u, 1 - mk.over['2.5'], h + a < 2.5); }
  return { id: `${lg}|${r.Date}|${r.HomeTeam}|${r.AwayTeam}`, lg, t, home: r.HomeTeam, away: r.AwayTeam, legs };
}

/** Calibration cells are market key x odds band; keys carry the sport (BML = NBA moneyline, TML = tennis match
 *  winner, the rest football), so cells are sport x market x band with the same shrink, cap and adopt rule. */
/** Graded legs from our own published days -> observations {key, odds, p (before any learned nudge), won, lg, t, sig}. */
export function ownObs(days) {
  const out = [];
  for (const d of days || []) for (const tr of d.tiers || []) for (const l of tr.legs || []) {
    if (l.result !== 'won' && l.result !== 'lost') continue;
    const p = Number(l.prob) - (Number(l.sig?.learn) || 0);
    if (!Number.isFinite(p) || !(l.odds > 1)) continue;
    out.push({ key: l.key, odds: l.odds, p, won: l.result === 'won' ? 1 : 0, lg: l.league || '', t: l.kickoff, sig: l.sig || null, own: true, sport: l.sport || sportOf(l.key) });
  }
  return out;
}

/* ---------- fitting ---------- */

/**
 * Shrunk, capped calibration per cell: adj = sum(won - p) / (n + prior), so n results move it n/(n+prior) of the
 * way to the raw miss; |adj| <= cap; cells under minN results stay 0. Returns {adj: {cell: x}, n: {cell: count}}.
 */
export function fitAdj(obs, { prior = PRIOR_N, cap = LEARN_CAP, minN = MIN_CELL } = {}) {
  const acc = new Map();
  for (const o of obs) {
    const c = learnCell(o.key, o.odds);
    if (!c) continue;
    const a = acc.get(c) || { n: 0, r: 0 };
    a.n++; a.r += o.won - o.p;
    acc.set(c, a);
  }
  const adj = {}, n = {};
  for (const [c, a] of [...acc].sort((x, y) => (x[0] < y[0] ? -1 : 1))) {
    n[c] = a.n;
    if (a.n < minN) continue;
    const v = Math.max(-cap, Math.min(cap, a.r / (a.n + prior)));
    if (Math.abs(v) >= 5e-4) adj[c] = r4(v);
  }
  return { adj, n };
}

/* ---------- evaluation ---------- */

const ll = (p, y) => { const q = Math.max(1e-6, Math.min(1 - 1e-6, p)); return -(y ? Math.log(q) : Math.log(1 - q)); };

/**
 * Score a learned adjustment (loadLearned() result or null) on matches: combo hit per tier with the production
 * selectCombo (one combo day = 09:30 UTC to 02:30 UTC next day), and log loss / Brier over every in-band leg.
 * v24: scored with the format production ships now (comboFormat(THREE_FROM): 3-leg tiers, v23 market mix), not the
 * 2-leg tiers of the past days in the window; `fmt` overrides it (tests).
 */
export function evaluate(matches, learned, fmt = comboFormat(THREE_FROM)) {
  const days = new Map();
  for (const m of matches) {
    const cd = comboDay(m.t);
    if (m.t >= cd.picksEnd) continue;
    if (!days.has(cd.id)) days.set(cd.id, []);
    days.get(cd.id).push(m);
  }
  const TT = fmt.tiers;
  const tiers = Object.fromEntries(TT.map((t) => [t.id, { name: t.name, legs: 0, legsWon: 0, combos: 0, combosWon: 0 }]));
  let lls = 0, br = 0, n = 0;
  for (const [id, ms] of [...days].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const analyses = ms.map((m) => ({
      match: { id: m.id, league: { id: m.lg, name: m.lg, order: LG_ORDER[m.lg] ?? 99 }, home: { name: m.home, short: m.home }, away: { name: m.away, short: m.away }, kickoff: m.t },
      st: null, inj: { home: null, away: null }, wx: null,
      legs: m.legs.map((l) => {
        const p = clampP(l.p + learnedAdj(learned, l.key, l.odds));
        if (tierOf(l.odds)) { lls += ll(p, l.won); br += (p - l.won) ** 2; n++; }
        return { key: l.key, odds: l.odds, src: 'Bet365', prob: p, market: l.p, model: null, injury: 0, move: 0, weather: 0, learn: 0, ev: p * l.odds - 1, won: l.won };
      }),
    }));
    const won = new Map(ms.flatMap((m) => m.legs.map((l) => [`${m.id}|${l.key}`, l.won])));
    const out = selectCombo(analyses, { seed: id, support: () => true, tiers: TT, perTier: fmt.perTier, famCaps: fmt.famCaps, mixNeed: fmt.mixNeed, famTiers: fmt.famTiers }); // history has no form data (v13 support gate untestable)
    TT.forEach((t, i) => {
      const legs = out[i].legs;
      if (!legs.length) return;
      const a = tiers[t.id];
      const w = legs.map((l) => won.get(`${l.matchId}|${l.key}`));
      a.legs += legs.length; a.legsWon += w.filter(Boolean).length;
      if (legs.length === fmt.perTier) { a.combos++; if (w.every(Boolean)) a.combosWon++; }
    });
  }
  for (const a of Object.values(tiers)) { a.legRate = a.legs ? r4(a.legsWon / a.legs) : null; a.comboRate = a.combos ? r4(a.combosWon / a.combos) : null; }
  return { days: days.size, legs: n, logLoss: n ? r4(lls / n * 10) / 10 : null, brier: n ? r4(br / n) : null, tiers };
}
const LG_ORDER = Object.fromEntries(['E0', 'SP1', 'I1', 'D1', 'F1', 'E1', 'N1', 'P1', 'B1', 'T1', 'SC0', 'I2', 'D2', 'SP2', 'F2', 'E2', 'E3', 'SC1', 'G1'].map((l, i) => [l, i]));

/**
 * Adopt only if the candidate beats the current adjustment on the held-out window: lower log loss AND no tier's
 * combo hit rate lower AND no tier's leg hit rate lower. Returns {adopt, why}.
 */
export function decide(cur, cand) {
  if (cand.logLoss == null || cur.logLoss == null) return { adopt: false, why: 'no held-out data' };
  if (!(cand.logLoss < cur.logLoss - 1e-6)) return { adopt: false, why: `log loss not better (${cand.logLoss} vs ${cur.logLoss})` };
  for (const [id, c] of Object.entries(cand.tiers)) {
    const o = cur.tiers[id];
    if ((c.comboRate ?? 0) < (o.comboRate ?? 0) - 1e-9) return { adopt: false, why: `${c.name} combo hit fell (${pctS(c.comboRate)} vs ${pctS(o.comboRate)})` };
    if ((c.legRate ?? 0) < (o.legRate ?? 0) - 1e-9) return { adopt: false, why: `${c.name} leg hit fell (${pctS(c.legRate)} vs ${pctS(o.legRate)})` };
  }
  return { adopt: true, why: `log loss ${cur.logLoss} -> ${cand.logLoss}, no tier worse` };
}
const pctS = (x) => (x == null ? '-' : `${(x * 100).toFixed(1)}%`);

/* ---------- reports ---------- */

/** Realized vs predicted hit rate grouped by f(obs) (market type, tier, league ...), in-band legs only. */
export function calibration(obs, f) {
  const g = new Map();
  for (const o of obs) {
    if (!tierOf(o.odds)) continue;
    const k = f(o);
    if (k == null) continue;
    const a = g.get(k) || { n: 0, won: 0, p: 0 };
    a.n++; a.won += o.won; a.p += o.p;
    g.set(k, a);
  }
  return Object.fromEntries([...g].sort((x, y) => y[1].n - x[1].n).map(([k, a]) => [k, { n: a.n, hit: r4(a.won / a.n), predicted: r4(a.p / a.n), gap: r4((a.won - a.p) / a.n) }]));
}

/** Did a nudge help? Over own legs where it was non-zero: log loss with it vs without it (lower = helped). */
export function signalReport(obs) {
  const out = {};
  for (const s of ['weather', 'injury', 'line']) {
    let n = 0, w = 0, wo = 0;
    for (const o of obs) {
      const v = Number(o.sig?.[s]) || 0;
      if (!v) continue;
      n++; w += ll(o.p, o.won); wo += ll(clampP(o.p - v), o.won);
    }
    out[s] = n ? { n, logLossWith: r4(w / n), logLossWithout: r4(wo / n), helped: w < wo } : { n: 0 };
  }
  return out;
}

/** Neutral file: valid, no adjustment. */
export const neutral = (date) => ({ v: 1, version: 0, date, n: 0, adj: {} });

export { loadLearned, MIN_EV, devig };
