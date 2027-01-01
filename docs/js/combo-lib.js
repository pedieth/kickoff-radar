// Daily Combo: pure helpers. No DOM, no fetch, so node --test and the worker can both use them.
// Probability per leg = the sharp market (de-vigged, Dixon-Coles grid fitted to it), then an FPL injury nudge,
// a DraftKings line-movement nudge and a small weather nudge. Legs are chosen by that final probability.
// The stats model is still computed (shown in reasons, used for the injury nudge) but no longer blended in:
// on 2025-26 + 2026-27 football-data.co.uk (held out), 0.7/0.3 market/model hit 61.6% of legs and 27.9% of
// combos; market only hit 63.7% and 31.9% (scripts/backtest/README.md).
import { marketsFromXg, scoreGridXg, xgFromRatings } from './model.js?v=2';
import { teamSim, parseSummary, splitTitle } from './today-lib.js?v=2';
// combo-lib v5 (2026-12-27): NBA moneyline and tennis match winner legs (see combo-sports.js)
// combo-lib v6 (2026-12-28): FIRST_DAY (the public record starts at Day 1), basis per leg, shared-match repair

/* ---------- tiers ---------- */

// combo-lib v7 (2026-12-28, owner): every tier is exactly 2 legs from 2 matches; tier = total-odds range of the pair
// (Easy about 2.0 and up, each tier clearly above the one before), each leg inside the tier's per-leg band; quality
// steps (reliable leagues, EV, line, model agreement) relax inside the tier instead of shipping fewer legs.
// Ranges tuned on football-data.co.uk 2023-24 to 2026-27 (scripts/backtest/two-legs.mjs).
export const TIERS = [
  { id: 'banker', name: 'Double', lo: 1.90, hi: 2.20, legLo: 1.30, legHi: 1.62, strict: true, fairFloor: true },
  { id: 'value', name: 'Medium', lo: 2.60, hi: 3.50, legLo: 1.40, legHi: 2.10, strict: true },
  { id: 'bold', name: 'Hard', lo: 4.00, hi: 6.00, legLo: 1.85, legHi: 2.75, fairPm: 1, strict: true },
  { id: 'wild', name: 'Extreme', lo: 7.00, hi: 10.00, legLo: 2.40, legHi: 3.40, strict: true },
];
// combo-lib v12 (2026-12-29, owner; replaces the v8 draw + over 2.5 specialty from the 2026-12-30 combo): Extreme is
// exactly 2 legs from 2 matches, total 7.00-10.00, BOTH legs inside 2.40-3.40 (no short-priced filler next to a long
// leg), any allowed market (a draw only when it qualifies like any other leg). Every leg must pass strictLegOk: EV not
// negative at the offered price (our chance x odds >= 1), our chance not below the de-vigged market, the stats model
// (when present) not clearly against it, line not moving against it, and real support behind it (form / table data
// for both sides or a stats model: legSupport). Only quality steps 0 and 2 (reliable leagues, then any league, same
// checks); no relaxed band or nearest-odds steps. Since v14 (below) a tier with no strict pair falls back to the
// best-supported pair in its band instead of shipping no picks.
// Held-out numbers: scripts/backtest/README.md "Extreme v12".
// combo-lib v13 (2026-12-29 13:44 UTC+3:30, owner: nothing is forced in any tier): the v12 checks apply to EVERY tier
// (strict: true), any allowed market, no fixed patterns. A leg also needs the stats model (when present) at or above
// the market (MODEL_TOL rounding) and recent form that points the same way as the pick (formAgrees). No qualifying
// pair = that tier has no picks. README "Every tier strict (v13)".
// combo-lib v8 (2026-12-28, owner): Extreme is a football specialty pair: a draw in one match + over 2.5 goals in
// another (TIERS[3].pattern), any leg odds, total still 7.00-10.00; the generic Extreme pick is only the fallback
// when no such pair exists. Held out 2025-26 + 2026-27: hit 14.3% @7.55, return +6.8% vs 11.9% @8.38, -4.5%
// (train 14.4% vs 11.7%); two draws, draw + over 3.5 and over 3.5 pairs all did worse
// (scripts/backtest/README.md "Extreme specialty").
// combo-lib v9 (2026-12-28, owner: higher hit rate): Hard reads a football leg priced by Polymarket (1st-half totals,
// totals, BTTS) at Polymarket's own chance instead of our goal grid (TIERS[2].fairPm). The grid over-rates some of
// these markets (1st half over 1.5 by about 2 pts, over 1.5 by 1 pt), and the safest-pair rule chased exactly those
// legs. Real Polymarket prices at the 09:30 UTC publish, Aug-Dec 2026: Hard 16.7% -> 22.5% (102 days); football-data
// seasons with modelled Polymarket prices: 2023-25 20.8% -> 24.8%, 2025-26 20.9% -> 25.2%, return up in every part.
// Easy and Medium with the same rule were mixed, so they keep our probability (scripts/backtest/README.md "Wide pool").
/** Reason line added to each leg of a specialty pattern pair. */
export const PATTERN_NOTE = 'Extreme specialty: a draw in one match, over 2.5 goals in another';
/** Steps a pattern pair may use (strict to "any league, weaker price"); none of them uses the per-leg band. */
const PATTERN_STEPS = 6;
/** True when two legs fill a tier pattern (one leg per pattern key, in either order). */
export function fitsPattern(legs, pattern) {
  if (!pattern) return true;
  const a = legs.map((l) => l.key).sort(), b = [...pattern].sort();
  return a.length === b.length && a.every((k, i) => k === b[i]);
}
export const LEGS_PER_TIER = 2;
// combo-lib v23 (owner 2027-01-01 23:03 Tehran, from the 2027-01-02 combo; published days never change):
// every tier is EXACTLY 3 legs from 3 different matches, tier TOTAL ranges unchanged, per-leg bands re-derived for
// 3 legs (about the cube root of the total range, widened so a short leg can sit next to a longer one).
// README "v23".
export const THREE_FROM = '2027-01-02';
export const TIERS3 = [
  { id: 'banker', name: 'Double', lo: 1.90, hi: 2.20, legLo: 1.15, legHi: 1.45, strict: true, fairFloor: true },
  { id: 'value', name: 'Medium', lo: 2.60, hi: 3.50, legLo: 1.25, legHi: 1.80, strict: true },
  { id: 'bold', name: 'Hard', lo: 4.00, hi: 6.00, legLo: 1.40, legHi: 2.30, fairPm: 1, strict: true },
  { id: 'wild', name: 'Extreme', lo: 7.00, hi: 10.00, legLo: 1.65, legHi: 2.70, strict: true },
];
/** v23 market mix (owner 2027-01-01, firm, overrides the v22 "cap off" verdict): across the day's legs at most
 *  FAM_CAPS[family] legs of one market family (BTTS: 1, every other family: 3 of 12), and at least one match-result
 *  (1X2) or double-chance leg when any qualifies (MIX_NEED). With every tier full the family cap alone forces at
 *  least 4 families (12 legs / 3). */
export const FAM_CAPS = { BTTS: 1, '*': 3 };
export const MIX_NEED = ['1X2', 'DC'];
/** v23 tuning: the day's single BTTS slot is the Hard tier's (held out, BTTS free for the first tier that wanted it
 *  cost Hard 24.8 -> 20.3; kept to Hard it is 24.2 and no tier is below the 2-leg v22 numbers; README "v23"). */
export const FAM_TIERS = { BTTS: ['bold'] };
/** Selection format of a combo day: 3-leg tiers + the v23 mix from THREE_FROM, else the 2-leg v22 rules. */
export function comboFormat(day) {
  if (String(day || '') >= THREE_FROM) return { tiers: TIERS3, perTier: 3, famCaps: FAM_CAPS, mixNeed: MIX_NEED, famTiers: FAM_TIERS };
  return { tiers: TIERS, perTier: LEGS_PER_TIER, famCaps: null, mixNeed: null, famTiers: null };
}
/** The tiers without the v12/v13 strict checks (relaxing quality steps, no EV / form gate). Not used in production;
 *  tests of data plumbing and selection mechanics use them with fixtures that carry no form data. */
export const LEGACY_TIERS = TIERS.map((t) => ({ ...t, strict: false, fairFloor: false }));
/** v12: quality steps a strict tier (Extreme) may use; the others relax and are never taken. */
export const STRICT_STEPS = [0, 2];
/** v13: recent form must point the same way as the pick (owner 2026-12-29: no BTTS for a side that saw both teams
 *  score in 1 of its last 5). Share of each side's last games that would have landed the leg >= prob - FORM_SLACK
 *  (draw and "12": both sides together; 1st half totals: average match goals, since the form has no half-time
 *  scores). Needs at least FORM_MIN games per side. 2nd half over 1.5 has its own gate (h2Ok). */
export const FORM_SLACK = 0.25;
export const FORM_MIN = 3;
export function formAgrees(l, slack = FORM_SLACK) {
  const st = l?.a?.st;
  if (!(st?.home?.n >= FORM_MIN && st?.away?.n >= FORM_MIN && Array.isArray(st.home.scores) && Array.isArray(st.away.scores))) return false;
  const [k, x, y] = String(l.key).split(':');
  const need = l.prob - slack;
  const share = (s, test) => s.scores.filter(test).length / s.scores.length;
  const both = (test) => share(st.home, test) >= need - 1e-9 && share(st.away, test) >= need - 1e-9;
  const pooled = (test) => (st.home.scores.filter(test).length + st.away.scores.filter(test).length) / (st.home.scores.length + st.away.scores.length) >= need - 1e-9;
  const side = (home, test) => share(home ? st.home : st.away, test) >= need - 1e-9;
  if (k === 'OU') { const line = Number(x); return both((g) => (g.f + g.a > line) === (y === 'O')); }
  if (k === 'BTTS') return bttsAgrees(st, x === 'Y', l.prob, slack);
  if (k === 'H1OU') {
    const avg = (s) => (s.gf + s.ga) / s.n;
    const cut = Math.max(0, slack - FORM_SLACK) * 2; // relaxed form gate: 0.2 goals lower per 10 pts of extra slack
    const lo = (Number(x) >= 1.5 ? 2.2 : 1.8) - cut, mean = (Number(x) >= 1.5 ? 2.7 : 2.2) - cut;
    return avg(st.home) >= lo && avg(st.away) >= lo && (avg(st.home) + avg(st.away)) / 2 >= mean;
  }
  if (k === '1X2' && x === 'D') return pooled((g) => g.f === g.a);
  if (k === '1X2') return side(x === 'H', (g) => g.f > g.a);
  if (k === 'DC' && x === '12') return pooled((g) => g.f !== g.a);
  if (k === 'DC') return side(x === '1X', (g) => g.f >= g.a);
  if (k === 'AH') { const line = Number(x); return side(y === 'H', (g) => g.f - g.a > -line); }
  if (k === 'H2OU') return true;
  return false;
}
/** v15 (owner 2026-12-30: BTTS stays allowed but must be picked more precisely). Both teams to score needs:
 *  share of each side's recent games that landed it >= chance - slack x BTTS_TIGHT (half the usual slack), and
 *  yes: each side scored in AND conceded in >= BTTS_SIDE of its recent games;
 *  no: at least one side failed to score or kept a clean sheet in >= BTTS_SIDE of its recent games.
 *  BTTS_SIDE drops by the extra slack a relaxed level allows. */
export const BTTS_TIGHT = 0.5;
export const BTTS_SIDE = 0.6;
export function bttsAgrees(st, yes, prob, slack = FORM_SLACK) {
  const share = (s, test) => s.scores.filter(test).length / s.scores.length;
  const need = prob - slack * BTTS_TIGHT;
  const hit = (g) => (g.f > 0 && g.a > 0) === yes;
  if (!(share(st.home, hit) >= need - 1e-9 && share(st.away, hit) >= need - 1e-9)) return false;
  const side = BTTS_SIDE - Math.max(0, slack - FORM_SLACK);
  if (yes) return [st.home, st.away].every((s) => share(s, (g) => g.f > 0) >= side - 1e-9 && share(s, (g) => g.a > 0) >= side - 1e-9);
  return [st.home, st.away].some((s) => share(s, (g) => g.f === 0 || g.a === 0) >= side - 1e-9);
}
/** v12/v13: a real reason behind a leg besides its price: recent form that agrees with it (formAgrees), or, when a
 *  side has too little form data, a stats model at or above the market. */
export function legSupport(l) {
  const st = l?.a?.st;
  if (st?.home?.n >= FORM_MIN && st?.away?.n >= FORM_MIN) return formAgrees(l);
  return Number.isFinite(l?.model) && Number.isFinite(l?.market) && l.model >= l.market - MODEL_TOL;
}
/** Allowance when comparing the stats model with the market (0: the model must be at or above it). */
export const MODEL_TOL = 0;
/** v12/v13: a leg a strict tier may use (see TIERS comment); `support` = legSupport unless a backtest replaces it. */
export function strictLegOk(l, t, support = legSupport) {
  if (!l || !inLegBand(l.odds, t)) return false;
  if (!(Number.isFinite(l.ev) && l.ev >= 0)) return false;
  if (!l.fair && Number.isFinite(l.market) && l.prob < l.market - 1e-9) return false;
  if (Number.isFinite(l.model) && Number.isFinite(l.market) && l.model < l.market - MODEL_TOL) return false;
  return !!support(l);
}

/** True when a side-by-side form check is possible (both sides have FORM_MIN games with scores). */
export const hasForm = (l) => { const st = l?.a?.st; return st?.home?.n >= FORM_MIN && st?.away?.n >= FORM_MIN && Array.isArray(st.home.scores) && Array.isArray(st.away.scores); };

// combo-lib v14 (2026-12-29 13:59 UTC+3:30, owner: NO tier may ever be empty). The v13 strict checks still rank first
// (quality 0 = reliable league, 2 = any league). When no pair passes them for a tier, the tier falls back one level
// at a time to the best-supported pair inside its odds range and per-leg band (never a fixed market pattern):
//   3 price up to RELAX_EV (about 3%, normal bookmaker margin) under our chance; everything else strict
//   4 as 3, stats model up to RELAX_MODEL (2 pts) under the market
//   5 as 4, recent form gate relaxed (share >= chance - RELAX_FORM_SLACK; no form data: the level-4 model check)
//   6 no clear contrary evidence, some data behind it: price >= MIN_EV, model >= market - MAX_MODEL_GAP, form (when
//     there) >= chance - CONTRA_FORM_SLACK, chance >= market - CONTRA_PROB, line not moved against
//   7 as 6 with no form or model data at all (the de-vigged sharp price alone, nothing against it)
// Every level keeps the line check (DraftKings move at most MAX_MOVE_AGAINST against) and the market whitelist.
// Inside a level reliable leagues come first. The tier carries `quality` (level) and `relaxed` (plain words).
export const RELAX_EV = -0.03;
export const RELAX_MODEL = 0.02;
export const RELAX_FORM_SLACK = 0.35;
export const CONTRA_FORM_SLACK = 0.45;
export const CONTRA_PROB = 0.01;
export const RELAX_LEVELS = [3, 4, 5, 6, 7];
export const RELAX_TEXT = {
  3: 'Relaxed: price up to 3% under the fair chance (normal bookmaker margin)',
  4: 'Relaxed: price up to 3% under fair, stats model within 2 pts of the market',
  5: 'Relaxed: price, model and recent-form checks loosened (nothing clearly against the picks)',
  6: 'Relaxed: best-supported pair left (nothing clearly against the picks)',
  7: 'Relaxed: sharp market price only, no form or model data (nothing against the picks)',
};
/** v14: nothing clearly against the leg (the floor every relaxed level keeps). */
export function noContrary(l) {
  if (!(Number.isFinite(l?.ev) && l.ev >= MIN_EV)) return false;
  if ((l.move || 0) < -MAX_MOVE_AGAINST) return false;
  if (!l.fair && Number.isFinite(l.market) && l.prob < l.market - CONTRA_PROB - 1e-9) return false;
  if (Number.isFinite(l.model) && Number.isFinite(l.market) && l.model < l.market - MAX_MODEL_GAP - 1e-9) return false;
  if (hasForm(l) && !formAgrees(l, CONTRA_FORM_SLACK)) return false;
  return true;
}
/** v14: a leg relaxed level `lv` (3..7) may use in tier t (band, line and whitelist checks are the caller's / always on). */
export function relaxedLegOk(l, t, lv, support = legSupport) {
  if (!l || !inLegBand(l.odds, t) || !noContrary(l)) return false;
  const hasModel = Number.isFinite(l.model) && Number.isFinite(l.market);
  if (lv >= 7) return true;
  if (lv === 6) return hasForm(l) || hasModel;
  if (l.ev < RELAX_EV - 1e-9) return false;
  if (!l.fair && Number.isFinite(l.market) && l.prob < l.market - 1e-9) return false;
  const gap = lv >= 4 ? RELAX_MODEL : MODEL_TOL;
  if (hasModel && l.model < l.market - gap - 1e-9) return false;
  if (support !== legSupport && lv <= 4) return !!support(l); // a backtest's own support check
  if (lv === 3) return !!support(l);
  if (lv === 4) return hasForm(l) ? formAgrees(l) : hasModel; // the model gap above already allows 2 pts
  return hasForm(l) ? formAgrees(l, RELAX_FORM_SLACK) : hasModel; // 5
}

// combo-lib v10 (2026-12-29, owner): legs may use ONLY these football markets. Everything else (Under 3.5 and other
// lines, 1st half unders, over 0.5, draw no bet, NBA / tennis legs ...) is never picked.
//   1X2 home / draw / away; double chance 1X, X2, 12; total goals over 1.5 / 2.5 / 3.5 and under 1.5 / 2.5;
//   1st half over 0.5 / 1.5; both teams to score yes / no; handicap plus side +1.5 / +2.5 for home or away
//   (AH:<line>:<side>, Polymarket spreads); 2nd half over 1.5 (H2OU, Polymarket) only in a match where both teams
//   score and concede most of their recent goals after half-time (h2Ok).
export const ALLOWED_MARKETS = new Set([
  '1X2:H', '1X2:D', '1X2:A',
  'DC:1X', 'DC:X2', 'DC:12',
  'OU:1.5:O', 'OU:2.5:O', 'OU:3.5:O', 'OU:1.5:U', 'OU:2.5:U',
  'H1OU:0.5:O', 'H1OU:1.5:O',
  'BTTS:Y', 'BTTS:N',
  'AH:1.5:H', 'AH:1.5:A', 'AH:2.5:H', 'AH:2.5:A',
  'H2OU:1.5:O',
]);
export const marketAllowed = (key) => ALLOWED_MARKETS.has(String(key || ''));

// combo-lib v11 (2026-12-29 10:15 UTC+3:30, owner): NBA moneyline and tennis match winner may come back, but only as
// high-quality legs, for combos dated OTHER_FROM and later (the 2026-12-29 combo and every published day keep v10).
// A leg qualifies (otherLegOk) when: priced by a sharp source we already read (Polymarket mid, else DraftKings
// de-vigged), its odds are inside the tier's per-leg band and the market chance is at least 1 / the band's top,
// no key-player doubt (NBA: none of either side's ESPN season leaders on the ESPN injury list, and the list must have
// loaded; tennis: no retirement or walkover in the last 14 days, already dropped in analyseOther), and EV not negative
// (OTHER_MIN_EV allows the 2-decimal rounding of the shown price). Football stays the default: a pair with a
// non-football leg replaces the tier's football pair only when it is strictly safer (joint chance beyond the tie
// margin) or, inside the tie, clearly better value, at the same or a stricter quality step (0 to 3). Extreme tries
// it only when its football specialty pair is missing. Same tier rules: 2 legs, 2 matches, same ranges.
// OTHER_TIERS = which sports each tier may mix in, set from the held-out backtest
// (scripts/backtest/sports/mixed-v11.mjs, README "Mixed sports v11"); an empty list = off for that tier.
export const OTHER_FROM = '2026-12-30';
export const OTHER_MARKETS = new Set(['BML:H', 'BML:A', 'TML:H', 'TML:A']);
export const OTHER_SRC = new Set(['Polymarket', 'DraftKings']);
export const OTHER_MIN_EV = -0.005;
export const OTHER_STEPS = 4; // quality steps 0..3 (strict ones, per-leg band kept)
// Held out 2025-07 to 2026-12 (matched days, football only -> mixed), shipped config: Easy 47.6 -> 47.9, Medium
// 34.2 -> 37.2, Hard 21.4 -> 22.0, Extreme 14.0 -> 14.6. Tennis in Extreme cost train 13.6 -> 13.2, so Extreme stays
// football; NBA cost held-out Medium 34.2 -> 31.0 and Hard 21.4 -> 20.2 (train Easy 50.3 -> 47.8), so NBA is off in
// every tier (code kept, gated).
export const OTHER_TIERS = { banker: ['tennis'], value: ['tennis'], bold: ['tennis'], wild: ['basketball'] };
/** Sports tier `tierId` may mix in on combo day `day` (none before OTHER_FROM). */
export function otherSports(day, tierId, { from = OTHER_FROM, tiers = OTHER_TIERS } = {}) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day) || day < from) return [];
  return tiers[tierId] || [];
}
/** A non-football leg is good enough for tier t (see v11 above). l.a = its analysis. */
export function otherLegOk(l, t) {
  if (!l || !OTHER_MARKETS.has(l.key) || !l.a) return false;
  if (!OTHER_SRC.has(l.a.sharpSrc)) return false;
  if (l.a.doubt) return false;
  if (!inLegBand(l.odds, t)) return false;
  if (!(Number.isFinite(l.market) && l.market >= 1 / (t.legHi ?? 1e9) - 1e-9)) return false;
  return Number.isFinite(l.ev) && l.ev >= OTHER_MIN_EV;
}
/** 2nd half over 1.5 gate (h2 = {home, away, h2h}, each {n games with a half-time score, goals, second}): either
 *  both sides' recent games (at least H2_MIN_GAMES each) or their recent meetings (at least H2_MIN_H2H) put at least
 *  H2_SHARE of all goals after half-time. */
export const H2_SHARE = 0.6;
export const H2_MIN_GAMES = 5;
export const H2_MIN_H2H = 3;
const h2Share = (x, min) => !!x && x.n >= min && x.goals > 0 && x.second / x.goals >= H2_SHARE - 1e-9;
export const h2Form = (h2) => !!h2 && h2Share(h2.home, H2_MIN_GAMES) && h2Share(h2.away, H2_MIN_GAMES);
export const h2Meet = (h2) => !!h2 && h2Share(h2.h2h, H2_MIN_H2H);
/** H2H is secondary to current form (owner 2026-12-29): recent meetings alone can trigger the leg only when both
 *  sides' current games (at least H2_MIN_GAMES each) also lean to the 2nd half (H2_FORM_FLOOR of their goals). */
export const H2_FORM_FLOOR = 0.5;
const formLeans = (h2) => !!h2 && ['home', 'away'].every((s) => h2[s] && h2[s].n >= H2_MIN_GAMES && h2[s].goals > 0 && h2[s].second / h2[s].goals >= H2_FORM_FLOOR - 1e-9);
export const h2Ok = (h2) => h2Form(h2) || (h2Meet(h2) && formLeans(h2));
/** Head-to-head only counts from the start of last season (1 July a year before the current season began; owner
 *  2026-12-29: older meetings mislead once squads and coaches change). No free manager-change source yet. */
export function h2hSince(t) {
  const d = new Date(t);
  const y = d.getUTCMonth() >= 6 ? d.getUTCFullYear() : d.getUTCFullYear() - 1;
  return Date.UTC(y - 1, 6, 1);
}
/** 2nd-half goal split of finished games: [{ft:{h,a}, ht:{h,a}}] -> {n, goals, second} (games without a half-time
 *  score are skipped). */
export function halfSplit(games) {
  let n = 0, goals = 0, second = 0;
  for (const g of games || []) {
    if (!g?.ft || !g?.ht || ![g.ft.h, g.ft.a, g.ht.h, g.ht.a].every(Number.isFinite)) continue;
    const tot = g.ft.h + g.ft.a, first = g.ht.h + g.ht.a;
    if (first > tot) continue;
    n++; goals += tot; second += tot - first;
  }
  return { n, goals, second };
}
/** Event ids the 2nd-half check needs from a match summary: each side's last games and its meetings since h2hSince. */
export function h2EventIds(summary, m) {
  const team = {};
  for (const blk of summary?.lastFiveGames || []) {
    const tid = String(blk.team?.id || '');
    team[tid] = (blk.events || []).map((e) => String(e.id || '')).filter(Boolean).slice(0, 10);
  }
  const since = h2hSince(m.kickoff);
  const h2h = [];
  for (const ss of summary?.seasonseries || []) {
    if (!/head/i.test(ss.type || '')) continue;
    for (const e of ss.events || []) if (e.id && Date.parse(e.date) >= since && e.statusType?.completed !== false) h2h.push(String(e.id));
  }
  return { home: team[String(m.home.id)] || [], away: team[String(m.away.id)] || [], h2h: [...new Set(h2h)].slice(0, 6) };
}
/** Calibration cells of the weekly learning step: per-leg odds bands (the pre-v7 tier bands, kept so
 *  docs/data/learned.json keeps its meaning). Not the tiers any more. */
export const LEARN_BANDS = [
  { id: 'banker', lo: 1.10, hi: 1.30 },
  { id: 'value', lo: 1.40, hi: 1.60 },
  { id: 'bold', lo: 1.70, hi: 1.90 },
  { id: 'wild', lo: 2.00, hi: 2.40 },
];
/** Which per-leg odds bands each non-football sport may enter (backtest, scripts/backtest/README.md "Other sports").
 *  A leg's band is the highest LEARN_BANDS band starting at or below its odds. Football: all. */
export const SPORT_TIERS = { basketball: ['wild'], tennis: ['banker', 'bold', 'wild'] };
/** Sport of a leg key: BML = basketball moneyline, TML = tennis match winner, everything else football. */
export const sportOf = (key) => (/^BML:/.test(key) ? 'basketball' : /^TML:/.test(key) ? 'tennis' : 'football');
export const sportAllowed = (sport, bandId) => !SPORT_TIERS[sport] || SPORT_TIERS[sport].includes(bandId);
export const bandOf = (odds) => { let b = null; for (const x of LEARN_BANDS) if (odds >= x.lo - 1e-9) b = x.id; return b; };
export const sportLegOk = (sport, odds) => !SPORT_TIERS[sport] || sportAllowed(sport, bandOf(odds));
/** Legs a published tier should have: 2 for v7 days (range 'total'); before that 3, Extreme 2. */
export const expectedLegs = (t) => (Number.isInteger(t?.n) && t.n > 0 ? t.n : t?.range === 'total' ? LEGS_PER_TIER : t?.id === 'wild' ? 2 : 3);
/** The range line of a published tier, true to the rules of its own day: "total odds 1.90-2.20, 2 legs" (v7) or
 *  "each leg 1.10-1.30" (days before). `sep` joins the numbers ('–' in the app, ' to ' on tips pages). */
export function rangeText(t, fx = (x) => Number(x).toFixed(2), sep = '–') {
  const def = TIERS.find((x) => x.id === t?.id) || {};
  const lo = t?.lo ?? def.lo, hi = t?.hi ?? def.hi;
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return '';
  return t?.range === 'total' ? `total odds ${fx(lo)}${sep}${fx(hi)}, ${expectedLegs(t)} legs` : `each leg ${fx(lo)}${sep}${fx(hi)}`;
}
export const inLegBand = (odds, t) => Number.isFinite(odds) && odds >= (t.legLo ?? 1) - 1e-9 && odds <= (t.legHi ?? 1e9) + 1e-9;

/**
 * Reliable competitions (deep, sharp markets and full data): ESPN league ids, football-data.co.uk codes for the
 * backtest, and NBA / ATP / WTA. Lower tiers (English National League, League Two, regional cups ...) are used
 * only when a tier cannot be filled from these.
 */
export const RELIABLE_LEAGUES = new Set([
  775, 776, 20296, // Champions League, Europa League, Conference League
  700, 740, 730, 720, 710, // top five
  725, 715, 3914, 3901, 3946, 735, 3927, // Eredivisie, Primeira, Championship, Belgium, Turkey, Scotland, 2. Bundesliga
  'E0', 'SP1', 'I1', 'D1', 'F1', 'N1', 'P1', 'E1', 'B1', 'T1', 'SC0', 'D2',
]);
export const isReliable = (league, sport = 'football') => (sport !== 'football' ? true : RELIABLE_LEAGUES.has(league?.id));
export const QUALITY_EV = -0.02;       // strict step: price no worse than 2% under our probability
export const MAX_MOVE_AGAINST = 0.01;  // strict step: DraftKings line moved at most 1 pt against the leg
export const MAX_MODEL_GAP = 0.06;
export const MAX_EV = Infinity;     // strict step: stats model at most 6 pts below the market
const POOL_CAP = 160;
export const PAIR_BY = 'prob';          // 'prob' = safest pair in range; 'ev' = best value first (backtest option)                  // legs per pool considered for pairs (best first)
export const WINDOW_MS = 24 * 3600e3;
export const W_MARKET = 1;        // weight of the sharp market in the final probability (log-loss fit on 2022-25: 1.0)
export const W_MODEL = 0;         // weight of the stats model (0.3 until 2026-12-27; it lowered held-out hit rates)
export const MIN_EV = -0.05;      // a leg whose offered price is clearly worse than our probability is dropped
const P_TIE = 0.005;              // probabilities this close are a tie, broken by edge

export const inTier = (odds, t) => Number.isFinite(odds) && odds >= t.lo - 1e-9 && odds <= t.hi + 1e-9;

/* ---------- odds ---------- */

const r2 = (x) => Math.round(x * 100) / 100;

/** "21/20" -> 2.05, "EVS" -> 2. Anything unreadable -> null. */
export function fracToDec(s) {
  const t = String(s ?? '').trim().toLowerCase();
  if (t === 'evs' || t === 'evens' || t === 'even') return 2;
  const m = t.match(/^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/);
  if (!m || !(Number(m[2]) > 0)) return null;
  return 1 + Number(m[1]) / Number(m[2]);
}

/** American moneyline -> decimal: +105 -> 2.05, -155 -> 1.645. */
export function amerToDec(v) {
  const n = Number(String(v ?? '').replace(/^\+/, ''));
  if (!Number.isFinite(n) || Math.abs(n) < 100) return null;
  return n > 0 ? 1 + n / 100 : 1 + 100 / -n;
}

/** Polymarket price (0..1) -> decimal odds. */
export function priceToDec(p) {
  const n = Number(p);
  return n > 0 && n < 1 ? 1 / n : null;
}

export const implied = (dec) => (dec > 1 ? 1 / dec : null);

/** Normalise 1/odds so they sum to 1 (removes the bookmaker margin). Null if any price is missing. */
export function devig(odds) {
  const inv = odds.map((o) => (Number(o) > 1 ? 1 / Number(o) : NaN));
  if (inv.some((x) => !Number.isFinite(x))) return null;
  const s = inv.reduce((a, b) => a + b, 0);
  return inv.map((x) => x / s);
}

/**
 * Tradable price of a Polymarket market's first outcome (Yes / Over), or null if illiquid:
 * no two-sided book, a spread wider than 5c, under $500 liquidity, or not accepting orders.
 */
export function pmPrice(m, { maxSpread = 0.05, minLiq = 500 } = {}) {
  if (!m || m.closed || m.acceptingOrders === false) return null;
  const bid = Number(m.bestBid), ask = Number(m.bestAsk);
  if (!(bid > 0) || !(ask < 1) || !(ask > bid) || ask - bid > maxSpread + 1e-9) return null;
  if (!(Number(m.liquidityNum ?? m.liquidity) >= minLiq)) return null;
  return (bid + ask) / 2;
}

/* ---------- determinism ---------- */

export const utcDate = (ms) => new Date(ms).toISOString().slice(0, 10);

/** FNV-1a, so ties break the same way for everyone on a given UTC date. */
export function hash32(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}

/* ---------- leg keys ---------- */
// 1X2:H|D|A  DC:1X|X2|12  DNB:H|A  OU:<line>:O|U  H1OU:<line>:O|U  H2OU:<line>:O|U  BTTS:Y|N  AH:<line>:H|A (plus side)

export function legLabel(key, home, away) {
  const [k, a, b] = key.split(':');
  if (k === '1X2') return a === 'H' ? `${home} to win` : a === 'A' ? `${away} to win` : 'Draw';
  if (k === 'DC') return { '1X': `Double chance 1X (${home} or draw)`, X2: `Double chance X2 (${away} or draw)`, 12: 'Double chance 12 (no draw)' }[a];
  if (k === 'DNB') return `Draw no bet: ${a === 'H' ? home : away}`;
  if (k === 'OU') return `${b === 'O' ? 'Over' : 'Under'} ${a} goals`;
  if (k === 'H1OU') return `1st half ${b === 'O' ? 'over' : 'under'} ${a} goals`;
  if (k === 'H2OU') return `2nd half ${b === 'O' ? 'over' : 'under'} ${a} goals`;
  if (k === 'AH') return `${b === 'H' ? home : away} +${a} (handicap)`;
  if (k === 'BTTS') return `Both teams to score: ${a === 'Y' ? 'yes' : 'no'}`;
  if (k === 'BML' || k === 'TML') return `${a === 'H' ? home : away} to win`;
  return key;
}

export const marketName = (key) => ({ '1X2': 'Match result', DC: 'Double chance', DNB: 'Draw no bet', OU: 'Total goals', H1OU: '1st half goals', H2OU: '2nd half goals', AH: 'Handicap', BTTS: 'Both teams to score', BML: 'Moneyline', TML: 'Match winner' }[key.split(':')[0]] || '');

/** Probability of a leg from a marketsFromXg() result. */
export function legProb(key, mk) {
  const [k, a, b] = key.split(':');
  if (k === '1X2') return a === 'H' ? mk.home : a === 'A' ? mk.away : mk.draw;
  if (k === 'DC') return a === '1X' ? mk.dc1x : a === 'X2' ? mk.dcx2 : mk.dc12;
  if (k === 'DNB') return a === 'H' ? mk.dnbHome : mk.dnbAway;
  if (k === 'BTTS') return a === 'Y' ? mk.btts : 1 - mk.btts;
  if (k === 'AH') return (b === 'H' ? mk.ahHome : b === 'A' ? mk.ahAway : null)?.[a] ?? null;
  if (k === 'OU' || k === 'H1OU' || k === 'H2OU') {
    const p = (k === 'OU' ? mk.over : k === 'H1OU' ? mk.over1h : mk.over2h)?.[a];
    if (p == null) return null;
    return b === 'O' ? p : 1 - p;
  }
  return null;
}

/** Result of a leg from the final (and, for 1st-half legs, half-time) score: 'won' | 'lost' | 'void' | null (unknown). */
export function gradeLeg(key, ft, ht) {
  if (!ft || !Number.isFinite(ft.h) || !Number.isFinite(ft.a)) return null;
  const { h, a } = ft;
  const [k, x, y] = key.split(':');
  const res = (ok) => (ok ? 'won' : 'lost');
  if (k === '1X2') return res(x === 'H' ? h > a : x === 'A' ? a > h : h === a);
  if (k === 'DC') return res(x === '1X' ? h >= a : x === 'X2' ? a >= h : h !== a);
  if (k === 'DNB') return h === a ? 'void' : res(x === 'H' ? h > a : a > h);
  if (k === 'BTTS') return res((h > 0 && a > 0) === (x === 'Y'));
  if (k === 'OU') return res((h + a > Number(x)) === (y === 'O'));
  if (k === 'AH') return res(y === 'H' ? h + Number(x) > a : a + Number(x) > h);
  // NBA moneyline (overtime counts) and tennis match winner (ft = 1-0 to the winner): no draw, so a tie is unknown
  if (k === 'BML' || k === 'TML') return h === a ? null : res(x === 'H' ? h > a : a > h);
  if (k === 'H1OU') {
    if (!ht || !Number.isFinite(ht.h) || !Number.isFinite(ht.a)) return null;
    return res((ht.h + ht.a > Number(x)) === (y === 'O'));
  }
  if (k === 'H2OU') {
    if (!ht || !Number.isFinite(ht.h) || !Number.isFinite(ht.a)) return null;
    return res((h + a - ht.h - ht.a > Number(x)) === (y === 'O'));
  }
  return null;
}

/* ---------- offered prices ---------- */

const isHalfLine = (l) => Number.isFinite(l) && Math.abs((l * 2) % 2) === 1; // 1.5, 2.5 ... never 2.75 or 3

/** Offered prices from an ESPN summary: Bet365 (fractional) and DraftKings (american). [{key, odds, src}] */
export function espnOffers(summary) {
  const out = [];
  const odds = summary?.odds || [];
  const b365 = odds.find((o) => /bet ?365/i.test(o.provider?.name || ''));
  const t = b365?.bettingOdds?.teamOdds;
  if (t) {
    const add = (key, f) => { const d = fracToDec(f?.value); if (d) out.push({ key, odds: d, src: 'Bet365' }); };
    add('1X2:H', t.preMatchFullTimeResultHome); add('1X2:D', t.preMatchFullTimeResultDraw); add('1X2:A', t.preMatchFullTimeResultAway);
    add('DC:1X', t.preMatchDoubleChanceHomeOrDraw); add('DC:X2', t.preMatchDoubleChanceDrawOrAway); add('DC:12', t.preMatchDoubleChanceHomeOrAway);
    const line = Number(t.preMatchOverUnderHandicap?.value);
    if (isHalfLine(line)) { add(`OU:${line}:O`, t.preMatchGoalLineOver); add(`OU:${line}:U`, t.preMatchGoalLineUnder); }
  }
  const dk = odds.find((o) => /draftkings/i.test(o.provider?.name || ''));
  if (dk) {
    const add = (key, v) => { const d = amerToDec(v); if (d) out.push({ key, odds: d, src: 'DraftKings' }); };
    const ml = dk.moneyline;
    add('1X2:H', ml?.home?.close?.odds ?? dk.homeTeamOdds?.moneyLine);
    add('1X2:A', ml?.away?.close?.odds ?? dk.awayTeamOdds?.moneyLine);
    add('1X2:D', ml?.draw?.close?.odds ?? dk.drawOdds?.moneyLine);
    const line = Number(String(dk.total?.over?.close?.line ?? dk.overUnder ?? '').replace(/^[ou]/i, ''));
    if (isHalfLine(line)) { add(`OU:${line}:O`, dk.total?.over?.close?.odds ?? dk.overOdds); add(`OU:${line}:U`, dk.total?.under?.close?.odds ?? dk.underOdds); }
  }
  return out;
}

/** DraftKings open -> close movement in implied probability: {ml:{home,draw,away}, over, under}; positive = shortened. */
export function lineMoves(summary) {
  const dk = (summary?.odds || []).find((o) => /draftkings/i.test(o.provider?.name || ''));
  if (!dk) return null;
  const mv = (side) => {
    const o = implied(amerToDec(side?.open?.odds)), c = implied(amerToDec(side?.close?.odds));
    return o && c ? c - o : 0;
  };
  const sameLine = String(dk.total?.over?.open?.line || '') === String(dk.total?.over?.close?.line || '');
  return {
    ml: { home: mv(dk.moneyline?.home), draw: mv(dk.moneyline?.draw), away: mv(dk.moneyline?.away) },
    over: sameLine ? mv(dk.total?.over) : 0,
    under: sameLine ? mv(dk.total?.under) : 0,
  };
}

/** How far the line moved toward a leg (positive) or against it (negative), in implied probability. */
export function moveToward(key, mv) {
  if (!mv) return 0;
  const [k, a, b] = key.split(':');
  const { home, draw, away } = mv.ml;
  if (k === '1X2') return a === 'H' ? home : a === 'A' ? away : draw;
  if (k === 'DC') return a === '1X' ? -away : a === 'X2' ? -home : -draw;
  if (k === 'DNB') return a === 'H' ? home - away : away - home;
  if (k === 'OU') return b === 'O' ? mv.over : mv.under;
  if (k === 'H1OU' || k === 'H2OU') return 0.5 * (b === 'O' ? mv.over : mv.under);
  if (k === 'AH') return b === 'H' ? -away : -home;
  if (k === 'BTTS') return 0.5 * (a === 'Y' ? mv.over : mv.under);
  return 0;
}

export const lineNudge = (move) => Math.max(-0.02, Math.min(0.02, 0.3 * move));

/* ---------- learned calibration (docs/data/learned.json, written weekly by scripts/learn/learn.mjs) ---------- */

export const LEARN_CAP = 0.03;    // no learned adjustment ever moves a leg's probability by more than 3 points

/** Calibration cell of a leg: market key (O/U lines kept apart) x odds band (tier id). Null outside the tiers. */
export function learnCell(key, odds) {
  const t = LEARN_BANDS.find((x) => inTier(odds, x));
  return t ? `${key}|${t.id}` : null;
}

/**
 * Validate a parsed learned.json. Anything missing, malformed or out of range -> null (= no adjustment), so a bad
 * file can never break or skew the daily combo. Returns {version, date, n, adj: Map(cell -> capped number)}.
 */
export function loadLearned(d) {
  try {
    if (!d || typeof d !== 'object' || d.v !== 1 || !d.adj || typeof d.adj !== 'object' || Array.isArray(d.adj)) return null;
    const adj = new Map();
    for (const [cell, v] of Object.entries(d.adj)) {
      if (typeof v !== 'number' || !Number.isFinite(v) || !/^[A-Z0-9]+:[A-Za-z0-9.:]+\|[a-z]+$/.test(cell)) return null;
      adj.set(cell, Math.max(-LEARN_CAP, Math.min(LEARN_CAP, v)));
    }
    return { version: Number(d.version) || 0, date: String(d.date || ''), n: Number(d.n) || 0, adj };
  } catch { return null; }
}

/** Learned nudge for one leg (0 without a valid file or for a cell it doesn't cover). */
export function learnedAdj(learned, key, odds) {
  if (!learned?.adj?.size) return 0;
  const c = learnCell(key, odds);
  const v = c ? learned.adj.get(c) : 0;
  return Number.isFinite(v) ? Math.max(-LEARN_CAP, Math.min(LEARN_CAP, v)) : 0;
}

/* ---------- weather (Open-Meteo forecast, daily Action only) ---------- */

export const WX_WIND = 40;   // km/h at 10 m: strong wind
export const WX_RAIN = 4;    // mm/h: heavy rain
export const WX_SNOW = 1;    // cm/h: heavy snow
export const WX_MAX = 0.015; // cap on the nudge; untested on history, so kept very small

/** Worst wind / rain / snow from kickoff to two hours after, from an Open-Meteo `hourly` block (GMT times). */
export function wxAt(hourly, kickoff) {
  const t = hourly?.time || [];
  let wind = 0, rain = 0, snow = 0, n = 0;
  for (let i = 0; i < t.length; i++) {
    const ms = Date.parse(`${t[i]}Z`);
    if (!(ms >= kickoff - 3600e3 + 1 && ms <= kickoff + 2 * 3600e3)) continue;
    n++;
    wind = Math.max(wind, Number(hourly.wind_speed_10m?.[i]) || 0);
    rain = Math.max(rain, Number(hourly.precipitation?.[i]) || 0);
    snow = Math.max(snow, Number(hourly.snowfall?.[i]) || 0);
  }
  return n ? { wind, rain, snow } : null;
}

/** Small nudge toward unders and against BTTS in strong wind or heavy rain / snow; 0 otherwise or without data. */
export function weatherNudge(key, wx) {
  if (!wx) return 0;
  let s = 0;
  if (wx.wind >= WX_WIND) s += wx.wind >= WX_WIND + 15 ? 1 : 0.6;
  if (wx.rain >= WX_RAIN) s += wx.rain >= 2 * WX_RAIN ? 0.6 : 0.4;
  if (wx.snow >= WX_SNOW) s += 0.6;
  if (!s) return 0;
  const n = Math.min(WX_MAX, 0.01 * s);
  const [k, a, b] = key.split(':');
  if (k === 'OU' || k === 'H1OU' || k === 'H2OU') return b === 'O' ? -n : n;
  if (k === 'BTTS') return a === 'Y' ? -n : n;
  return 0;
}

/** Short weather note for a reason line, or ''. */
export function wxNote(wx) {
  if (!wx) return '';
  const bits = [];
  if (wx.wind >= WX_WIND) bits.push(`wind ${Math.round(wx.wind)} km/h`);
  if (wx.snow >= WX_SNOW) bits.push('heavy snow');
  else if (wx.rain >= WX_RAIN) bits.push('heavy rain');
  return bits.join(', ');
}

/** Slim Polymarket market for the combo (keeps the worker's memory small). */
export const slimPm = (m) => ({
  type: m.sportsMarketType,
  title: m.groupItemTitle || '',
  line: m.line != null ? Number(m.line) : null,
  outcomes: m.outcomes,
  price: pmPrice(m),
  eventId: String(m.events?.[0]?.id ?? ''),
  eventTitle: m.events?.[0]?.title || '',
  kickoff: Date.parse(String(m.gameStartTime || '').replace(' ', 'T').replace(/\+00$/, 'Z')) || null,
  ...(m.id != null ? { id: String(m.id) } : {}),
  ...(pmLeague(m) ? { league: pmLeague(m) } : {}),
});

/** Competition name of a Polymarket soccer market: "In the upcoming Israeli Premier League match between ..." in the
 *  event description, else the event's series title ("A League Soccer"), else ''. Friendlies keep their own name. */
export function pmLeague(m) {
  const e = m?.events?.[0] || {};
  const d = String(e.description || m?.description || '').match(/In the upcoming (.{2,60}?) (?:match|game) between/i);
  if (d) return d[1].trim();
  const s = e.series?.[0]?.title || '';
  return s.replace(/\s+soccer$/i, '').trim();
}

// v18 (2026-12-31, owner: "take matches and data from Polymarket directly"): every Polymarket-listed match is in the
// pick universe. A match ESPN does not carry is kept as a Polymarket-only fixture and graded from LiveScore (free
// public results feed), with Polymarket's own resolution as the last fallback (pmLegResult).
/** Final outcome of a closed Polymarket market: 'yes' (first outcome won), 'no', 'void' (resolved to a fair price
 *  other than 1 / 0: cancelled or unresolvable match), or null while not finally resolved. */
export function pmResolution(m) {
  if (!m || !m.closed) return null;
  const st = String(m.umaResolutionStatus || m.resolutionStatus || '').toLowerCase();
  const sts = (() => { const v = m.umaResolutionStatuses; if (Array.isArray(v)) return v; try { const a = JSON.parse(v || '[]'); return Array.isArray(a) ? a : []; } catch { return []; } })();
  if (st !== 'resolved' && !sts.includes('resolved')) return null;
  let op = m.outcomePrices;
  if (typeof op === 'string') { try { op = JSON.parse(op); } catch { return null; } }
  if (!Array.isArray(op) || op.length !== 2) return null;
  const [a, b] = op.map(Number);
  if (a === 1 && b === 0) return 'yes';
  if (a === 0 && b === 1) return 'no';
  return Number.isFinite(a) && Number.isFinite(b) ? 'void' : null;
}
/** Slim closed Polymarket market for grading (pmLegResult). */
export const slimPmRes = (m) => ({
  type: m.sportsMarketType, title: m.groupItemTitle || '', line: m.line != null ? Number(m.line) : null,
  outcomes: m.outcomes, res: pmResolution(m),
});
const pmArr = (x) => { if (Array.isArray(x)) return x; try { const v = JSON.parse(x); return Array.isArray(v) ? v : []; } catch { return []; } };
/** A leg's result from the match's resolved Polymarket markets (the same market mapping as pmOffers):
 *  'won' | 'lost' | 'void', or null when its market is missing or not finally resolved. */
export function pmLegResult(key, markets, home, away) {
  const [k, x, y] = String(key).split(':');
  const ml = (side) => markets.find((m) => m.type === 'moneyline' && (side === 'D' ? /^draw/i.test(m.title) : !/^draw/i.test(m.title) && (() => { const sh = teamSim(m.title, home), sa = teamSim(m.title, away); return side === 'H' ? sh > sa : sa > sh; })()));
  const yn = (r, want = 'yes') => (r == null ? null : r === 'void' ? 'void' : r === want ? 'won' : 'lost');
  if (k === '1X2') return yn(ml(x)?.res);
  if (k === 'DC') {
    const sides = x === '1X' ? ['H', 'D'] : x === 'X2' ? ['D', 'A'] : ['H', 'A'];
    const r = sides.map((s) => ml(s)?.res ?? null);
    if (r.includes('void')) return 'void';
    if (r.includes('yes')) return 'won';
    return r.every((v) => v === 'no') ? 'lost' : null;
  }
  if (k === 'OU' || k === 'H1OU' || k === 'H2OU') {
    const type = k === 'OU' ? 'totals' : k === 'H1OU' ? 'first_half_totals' : 'second_half_totals';
    const m = markets.find((z) => z.type === type && Number(z.line) === Number(x));
    return yn(m?.res, y === 'O' ? 'yes' : 'no');
  }
  if (k === 'BTTS') return yn(markets.find((z) => z.type === 'both_teams_to_score')?.res, x === 'Y' ? 'yes' : 'no');
  if (k === 'AH') {
    for (const m of markets) {
      if (m.type !== 'spreads' || Math.abs(Number(m.line)) !== Number(x)) continue;
      const fav = String(pmArr(m.outcomes)[0] ?? m.title).replace(/\s*\([^)]*\)\s*$/, '');
      const sh = teamSim(fav, home), sa = teamSim(fav, away);
      const favSide = sh > sa ? 'H' : sa > sh ? 'A' : null;
      if (favSide && favSide !== y) return yn(m.res, 'no'); // the leg is the other side +line: wins when the favourite fails
    }
    return null;
  }
  return null;
}

/** v19: full-time score from the match's resolved Polymarket team-total ladders ("Club Tijuana O/U 1.5" over yes,
 *  "O/U 2.5" no -> 2 goals), or null unless both sides are pinned to one number (consistent with the match total
 *  ladder when there is one). Lets a match no score feed carries still show its score. */
export function pmScore(markets, home, away) {
  const goals = (team) => {
    let lo = -Infinity, hi = Infinity; // goals > lo (an over that won), goals < hi (an over that lost)
    for (const m of markets || []) {
      if (m.type !== 'soccer_team_totals' || !Number.isFinite(m.line) || (m.res !== 'yes' && m.res !== 'no')) continue;
      const name = String(m.title).replace(/\s*O\/U\s*[\d.]+\s*$/i, '');
      const sh = teamSim(name, home), sa = teamSim(name, away);
      if ((team === 'H' ? sh <= sa : sa <= sh)) continue;
      if (m.res === 'yes') lo = Math.max(lo, m.line); else hi = Math.min(hi, m.line);
    }
    if (hi === 0.5 && lo === -Infinity) return 0;
    return hi - lo === 1 ? lo + 0.5 : null;
  };
  const h = goals('H'), a = goals('A');
  if (h == null || a == null) return null;
  for (const m of markets || []) {
    if (m.type !== 'totals' || !Number.isFinite(m.line) || (m.res !== 'yes' && m.res !== 'no')) continue;
    if ((h + a > m.line) !== (m.res === 'yes')) return null; // ladders disagree: trust neither
  }
  return { h, a };
}

/** v19: Polymarket events (search results) that are this match: both teams agree (either order) and the event
 *  starts within `gapMs` of the listed kick-off (a rescheduled match stays on its own day or the next). */
export function pmMatchEvents(events, home, away, kickoff, gapMs = 36 * 3600e3) {
  const out = [];
  for (const e of events || []) {
    const names = splitTitle(e.title);
    if (!names) continue;
    const s = Math.min(teamSim(names[0], home), teamSim(names[1], away)), sw = Math.min(teamSim(names[0], away), teamSim(names[1], home));
    if (Math.max(s, sw) <= 0) continue;
    const t = Date.parse(e.startTime || e.gameStartTime || e.endDate || '');
    if (!Number.isFinite(t) || !Number.isFinite(kickoff) || Math.abs(t - kickoff) > gapMs) continue;
    out.push({ id: String(e.id), slug: e.slug || '', more: /more markets/i.test(e.title) });
  }
  return out;
}

/** Offered prices from slim Polymarket markets of one match, plus its implied 1X2 / O/U 2.5 when liquid. */
export function pmOffers(markets, home, away) {
  const out = [];
  const ml = { H: null, D: null, A: null };
  let over25 = null;
  for (const m of markets) {
    if (m.price == null) continue;
    const add = (key, p) => { const d = priceToDec(p); if (d) out.push({ key, odds: d, src: 'Polymarket' }); };
    if (m.type === 'moneyline') {
      let side;
      if (/^draw/i.test(m.title)) side = 'D';
      else {
        const sh = teamSim(m.title, home), sa = teamSim(m.title, away);
        side = sh > sa ? 'H' : sa > sh ? 'A' : null;
      }
      if (!side) continue;
      ml[side] = m.price;
      add(`1X2:${side}`, m.price);
    } else if (m.type === 'spreads' && (Math.abs(m.line) === 1.5 || Math.abs(m.line) === 2.5)) {
      // "Leeds (-1.5)": first outcome = the team giving the goals; its "No" side = the other team +1.5
      const fav = String(pmArr(m.outcomes)[0] ?? m.title).replace(/\s*\([^)]*\)\s*$/, '');
      const sh = teamSim(fav, home), sa = teamSim(fav, away);
      const favSide = sh > sa ? 'H' : sa > sh ? 'A' : null;
      if (favSide) add(`AH:${Math.abs(m.line)}:${favSide === 'H' ? 'A' : 'H'}`, 1 - m.price);
    } else if ((m.type === 'totals' || m.type === 'first_half_totals' || m.type === 'second_half_totals') && isHalfLine(m.line)) {
      const k = m.type === 'totals' ? 'OU' : m.type === 'first_half_totals' ? 'H1OU' : 'H2OU';
      add(`${k}:${m.line}:O`, m.price); add(`${k}:${m.line}:U`, 1 - m.price);
      if (k === 'OU' && m.line === 2.5) over25 = m.price;
    } else if (m.type === 'both_teams_to_score') {
      add('BTTS:Y', m.price); add('BTTS:N', 1 - m.price);
    }
  }
  // v23: double chance from the moneyline's "No" side (No on the away win = home or draw, 1X), the same way the
  // handicap +1.5 comes from a spread's No side; before v23 DC was only ever priced by Bet365 (with its margin)
  const addNo = (key, p) => { if (p != null && p > 0 && p < 1) { const d = priceToDec(1 - p); if (d) out.push({ key, odds: d, src: 'Polymarket' }); } };
  addNo('DC:1X', ml.A); addNo('DC:X2', ml.H); addNo('DC:12', ml.D);
  const s = ml.H != null && ml.D != null && ml.A != null ? ml.H + ml.D + ml.A : 0;
  return { offers: out, x12: s > 0 ? [ml.H / s, ml.D / s, ml.A / s] : null, over25 };
}

/** v23: markets read at Polymarket's price whenever Polymarket quotes them. Before v23 the lowest quote won, so a
 *  match result or double chance always carried Bet365 / DraftKings margin (5-8%) and failed the EV >= 0 check, while
 *  BTTS and half totals (Polymarket-only) did not: the main reason 1X2 / DC legs were never picked (README "v23"). */
export const PM_FIRST = /^(1X2|DC):/;
/** Lowest offered price per leg (the most conservative quote) -> Map(key -> {odds, src}); PM_FIRST keys take the
 *  Polymarket quote when there is one. */
export function bestOffers(list) {
  const m = new Map();
  for (const o of list) {
    if (!(o.odds > 1)) continue;
    const c = m.get(o.key);
    const pmFirst = PM_FIRST.test(o.key);
    if (c && pmFirst && c.src === 'Polymarket' && o.src !== 'Polymarket') continue;
    if (!c || (pmFirst && o.src === 'Polymarket' && c.src !== 'Polymarket') || o.odds < c.odds) m.set(o.key, { odds: o.odds, src: o.src });
  }
  return m;
}

/* ---------- football-data.co.uk ---------- */

/** Minimal CSV parser (football-data has no quoted fields, but quotes are handled anyway). */
export function parseCsv(text) {
  const rows = [];
  for (const line of String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/)) {
    if (!line.trim()) continue;
    const cells = [];
    let cur = '', q = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (q) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
      else if (c === '"') q = true; else if (c === ',') { cells.push(cur); cur = ''; } else cur += c;
    }
    cells.push(cur);
    rows.push(cells);
  }
  if (!rows.length) return [];
  const head = rows[0].map((h) => h.trim());
  return rows.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? '').trim()])));
}

/** UK wall-clock time ("27/12/2026", "16:30") -> UTC ms (handles GMT/BST). */
export function londonToUtc(date, time) {
  const m = String(date).match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  const t = String(time || '12:00').match(/^(\d{1,2}):(\d{2})/);
  if (!m || !t) return null;
  const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  const guess = Date.UTC(y, Number(m[2]) - 1, Number(m[1]), Number(t[1]), Number(t[2]));
  const fmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const [hh, mm] = fmt.format(guess).split(':').map(Number);
  const off = ((hh * 60 + mm) - (Number(t[1]) * 60 + Number(t[2])) + 1440) % 1440; // 0 or 60
  return guess - (off > 720 ? off - 1440 : off) * 60e3;
}

/** Sharp 1X2 and O/U 2.5 from one football-data row: Betfair Exchange de-vigged, else the market average. */
export function sharpFromFd(row) {
  const num = (k) => Number(row[k]);
  const x12 = devig([num('BFEH'), num('BFED'), num('BFEA')]);
  const x12Avg = devig([num('AvgH'), num('AvgD'), num('AvgA')]);
  const ou = devig([num('BFE>2.5'), num('BFE<2.5')]);
  const ouAvg = devig([num('Avg>2.5'), num('Avg<2.5')]);
  return {
    x12: x12 || x12Avg, x12Src: x12 ? 'Betfair Exchange' : x12Avg ? 'market average' : null,
    over25: ou ? ou[0] : ouAvg ? ouAvg[0] : null, ouSrc: ou ? 'Betfair Exchange' : ouAvg ? 'market average' : null,
  };
}

/* ---------- pairing names across sources ---------- */

/** Best ESPN match for a pair of team names near a kickoff (both teams must agree), or null. */
export function findMatch(matches, home, away, kickoff, maxGapMs = 3 * 3600e3) {
  let best = null, bestS = 0;
  for (const m of matches) {
    if (Number.isFinite(kickoff) && Math.abs(m.kickoff - kickoff) > maxGapMs) continue;
    const s = Math.min(teamSim(m.home.name, home), teamSim(m.away.name, away));
    const sw = Math.min(teamSim(m.home.name, away), teamSim(m.away.name, home));
    const score = Math.max(s, sw) * 10 - (Number.isFinite(kickoff) ? Math.abs(m.kickoff - kickoff) / 3600e3 : 0);
    if (Math.max(s, sw) > 0 && score > bestS) { best = m; bestS = score; }
  }
  return best;
}

/* ---------- FPL injuries (Premier League only) ---------- */

const FPL_ALIAS = {
  'man utd': 'Manchester United', 'man city': 'Manchester City', spurs: 'Tottenham Hotspur',
  "nott'm forest": 'Nottingham Forest', wolves: 'Wolverhampton Wanderers', 'sheffield utd': 'Sheffield United',
};
export const fplTeamName = (n) => FPL_ALIAS[String(n || '').toLowerCase()] || n;

/**
 * bootstrap-static -> {teams, out}: players unavailable or doubtful, each with a key-player weight
 * (60% share of their team's top-11 FPL points, 40% share of the team's top-11 ownership).
 * 'u' (unavailable) players who left on loan or transfer are not injuries and are skipped.
 */
export function slimFpl(d) {
  const teams = (d?.teams || []).map((t) => ({ id: t.id, name: fplTeamName(t.name), short: t.short_name }));
  const byTeam = new Map();
  for (const e of d?.elements || []) {
    if (!byTeam.has(e.team)) byTeam.set(e.team, []);
    byTeam.get(e.team).push(e);
  }
  const out = [];
  for (const [team, list] of byTeam) {
    const top = (f) => list.map(f).sort((a, b) => b - a).slice(0, 11).reduce((s, x) => s + x, 0) || 1;
    const pts = top((e) => Math.max(0, Number(e.total_points) || 0));
    const sel = top((e) => Number(e.selected_by_percent) || 0);
    for (const e of list) {
      if (!['i', 's', 'd', 'u'].includes(e.status)) continue;
      if (e.status === 'u' && /join|loan|transfer|left the club|permanent/i.test(e.news || '')) continue;
      const weight = 0.6 * Math.max(0, Number(e.total_points) || 0) / pts + 0.4 * (Number(e.selected_by_percent) || 0) / sel;
      if (weight < 0.02) continue;
      const chance = e.chance_of_playing_next_round == null ? (e.status === 'd' ? 50 : 0) : Number(e.chance_of_playing_next_round);
      out.push({ team, name: e.web_name, status: e.status, chance, news: String(e.news || '').slice(0, 80), weight: Math.round(weight * 1000) / 1000 });
    }
  }
  return { teams, out };
}

/** A team's absentees from slim FPL data: {missing (weighted, 0..), names: ["Saka out", ...]}. */
export function teamAbsences(fpl, teamName) {
  if (!fpl?.teams?.length) return null;
  let best = null, bs = 0;
  for (const t of fpl.teams) { const s = teamSim(teamName, t.name); if (s > bs) { best = t; bs = s; } }
  if (!best) return null;
  const list = fpl.out.filter((p) => p.team === best.id).sort((a, b) => b.weight - a.weight);
  let missing = 0;
  const names = [];
  for (const p of list) {
    const gone = 1 - Math.max(0, Math.min(100, p.chance)) / 100;
    missing += p.weight * gone;
    if (p.weight >= 0.05 && gone >= 0.5 && names.length < 2) names.push(`${p.name} ${p.status === 's' ? 'suspended' : gone >= 1 ? 'out' : 'doubtful'}`);
  }
  return { missing, names };
}

export const injuryElo = (missing) => Math.min(80, 300 * (missing || 0));

/* ---------- BigBallsData absences (log-only) ---------- */

/** ESPN league ids BigBallsData covers for absences: the top five leagues and MLS. */
export const ABSENCE_LEAGUES = new Set([700, 740, 720, 730, 710, 770]);

/** BigBallsData's "Sun 2026-12-27 8:00 PM (UTC+03:30)" (or ISO) -> ms, else null. */
export function bbsTime(s) {
  const m = /(\d{4})-(\d{2})-(\d{2})\s+(\d{1,2}):(\d{2})\s*(AM|PM)\s*\(UTC([+-])(\d{2}):(\d{2})\)/i.exec(String(s || ''));
  if (!m) { const t = Date.parse(s); return Number.isFinite(t) && /\d{4}-\d{2}-\d{2}T/.test(String(s)) ? t : null; }
  let h = Number(m[4]) % 12;
  if (/pm/i.test(m[6])) h += 12;
  const off = (m[7] === '-' ? -1 : 1) * (Number(m[8]) * 60 + Number(m[9]));
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), h, Number(m[5])) - off * 60e3;
}

/**
 * One team's /v1/injuries?sport=football&team=... answer -> {n, names, asOf, ageDays} or null.
 * The free feed is mostly retrospective (who missed the team's latest held match, injuries and suspensions alike),
 * so it is recorded as an info-only factor and never moves a probability. No rows = unknown (null), not "nobody out",
 * because a team name the source does not know also answers with no rows.
 */
export function parseBbsAbsences(j, now = Date.now()) {
  const inj = j?.data?.injuries;
  const rows = Array.isArray(inj) ? inj : Array.isArray(inj?.value) ? inj.value : null;
  if (!rows) return null;
  const names = rows.map((r) => String(r?.display_name || r?.full_name || r?.player?.name || '').trim()).filter(Boolean);
  if (!names.length) return null;
  const asOf = bbsTime(j?.meta?.as_of) ?? bbsTime(inj?.fetchedAt);
  const ageDays = asOf != null ? Math.max(0, Math.round((now - asOf) / 864e5 * 10) / 10) : null;
  return { n: names.length, names: names.slice(0, 30), asOf, ageDays };
}

/** Info-only factors for one football match from per-team absences (BigBallsData): {absH, absA, absAge}. */
export function absenceFactors(home, away) {
  const f = {};
  const ok = (x) => Number.isFinite(x?.n) && x.n > 0;
  if (ok(home)) f.absH = home.n;
  if (ok(away)) f.absA = away.n;
  const ages = [ok(home) ? home.ageDays : null, ok(away) ? away.ageDays : null].filter(Number.isFinite);
  if (ages.length) f.absAge = Math.max(...ages);
  return f;
}

/* ---------- ClubElo ---------- */

/** ClubElo CSV (Rank,Club,Country,Level,Elo,From,To) -> [{club, country, elo}]. */
export function parseClubElo(text) {
  return parseCsv(text).map((r) => ({ club: r.Club, country: r.Country, elo: Number(r.Elo) })).filter((r) => r.club && r.elo > 0);
}

export function eloFor(list, teamName) {
  let best = null, bs = 0;
  for (const r of list || []) { const s = teamSim(teamName, r.club); if (s > bs) { best = r; bs = s; } }
  return best ? best.elo : null;
}

/* ---------- team stats from an ESPN summary ---------- */

const goalsOf = (g, home) => {
  const m = String(g.score || '').match(/(\d+)\s*-\s*(\d+)/);
  if (!m) return null;
  const [hs, as] = [Number(m[1]), Number(m[2])]; // ESPN scores read home-away
  return home ? { f: hs, a: as } : { f: as, a: hs };
};

/** Form, last-5 goals and table position for both teams of a match. */
export function teamStats(summary, m) {
  const S = parseSummary(summary, m.home.id, m.away.id);
  const one = (t) => {
    const games = S.form[t.id] || [];
    let w = 0, d = 0, l = 0, gf = 0, ga = 0, n = 0, scored = 0;
    const scores = [];
    for (const g of games) {
      if (g.result === 'W') w++; else if (g.result === 'D') d++; else if (g.result === 'L') l++;
      const x = goalsOf(g, g.home);
      if (x) { gf += x.f; ga += x.a; n++; if (x.f > 0) scored++; scores.push(x); }
    }
    const row = S.table?.rows.find((r) => r.id === t.id);
    const gp = Number(row?.gp) || 0;
    return {
      w, d, l, n, gf, ga, scored, scores,
      rank: row ? Number(row.rank) : null, gp,
      gdpg: gp ? Number(String(row.gd).replace('+', '')) / gp : null,
      ppg: gp ? Number(row.pts) / gp : null,
    };
  };
  const since = h2hSince(m.kickoff);
  const recent = S.h2h.filter((g) => !(g.date < since)); // only current / last season meetings (owner 2026-12-29)
  const h2h = { n: recent.length, homeWins: 0, awayWins: 0, draws: 0 };
  for (const g of recent) {
    if (!g.winnerId) h2h.draws++;
    else if (g.winnerId === m.home.id) h2h.homeWins++;
    else if (g.winnerId === m.away.id) h2h.awayWins++;
  }
  return { home: one(m.home), away: one(m.away), h2h, tableSize: S.table?.size || 0 };
}

/**
 * Stats rating for the Open Model when ClubElo is unavailable: an Elo-like number from the season's goal
 * difference per game (shrunk toward 0 for few games) and the last five games' goal difference.
 */
export function pseudoElo(s) {
  if (!s) return null;
  const season = s.gdpg != null ? s.gdpg * (s.gp / (s.gp + 5)) : null;
  const form = s.n ? (s.gf - s.ga) / s.n : null;
  if (season == null && form == null) return null;
  return 1500 + 110 * (season ?? 0) + 60 * (form ?? 0) * (season == null ? 1.5 : 1);
}

/** Scoring tempo from the last five games of both teams (1 = average), half-shrunk toward 1. */
export function tempo(st) {
  const n = st.home.n + st.away.n;
  if (!n) return 1;
  const perGame = (st.home.gf + st.home.ga + st.away.gf + st.away.ga) / n;
  return Math.max(0.85, Math.min(1.2, 1 + (perGame / 2.7 - 1) * 0.5));
}

/* ---------- fitting the score grid to the market ---------- */

function fastProbs(lambda, mu) {
  const g = scoreGridXg(lambda, mu);
  let h = 0, a = 0, u = 0;
  for (let i = 0; i < g.length; i++) for (let j = 0; j < g.length; j++) {
    const v = g[i][j];
    if (i > j) h += v; else if (i < j) a += v;
    if (i + j <= 2) u += v;
  }
  return { h, a, o: 1 - u };
}

/**
 * Expected goals whose Dixon-Coles grid best reproduces the market's 1X2 (and O/U 2.5 when given).
 * Coarse grid search, then a fine local search. Without an O/U price the total is held near `totalHint`.
 */
export function fitXg(x12, over25, totalHint = 2.6) {
  const [pH, , pA] = x12;
  const err = (l, m) => {
    const p = fastProbs(l, m);
    const e = (p.h - pH) ** 2 + (p.a - pA) ** 2;
    return over25 != null ? e + (p.o - over25) ** 2 : e + 0.002 * (l + m - totalHint) ** 2;
  };
  let best = [1.35, 1.1], be = Infinity;
  for (let l = 0.2; l <= 4.01; l += 0.2) for (let m = 0.2; m <= 4.01; m += 0.2) {
    const e = err(l, m);
    if (e < be) { be = e; best = [l, m]; }
  }
  for (const step of [0.1, 0.05, 0.02, 0.01]) {
    let moved = true;
    while (moved) {
      moved = false;
      for (const [dl, dm] of [[step, 0], [-step, 0], [0, step], [0, -step]]) {
        const l = best[0] + dl, m = best[1] + dm;
        if (l < 0.1 || m < 0.1) continue;
        const e = err(l, m);
        if (e < be - 1e-12) { be = e; best = [l, m]; moved = true; }
      }
    }
  }
  return { lambda: best[0], mu: best[1], err: be };
}

/* ---------- one match -> priced candidate legs ---------- */

/** v24 (2027-01-02, owner: remove what lowers accuracy, raise what helps; README "v24 ablation"): the goal grid
 *  fitted to the sharp price over-rates the draw (football-data 2023-25: grid 26.8% vs 26.2% drawn, 13,649 matches;
 *  held out 2025-27: 26.6% vs 26.2%, 9,742). Shift per 5-pt bucket of the grid's draw chance (bucket = floor(p x 20)),
 *  fitted on 2023-25 only (residual / (n + 300), n >= 150), applied to the market chance of a draw leg on a
 *  football-data basis. Of 24 ablation variants it was the only one with every tier at or above v23 held out AND on
 *  train (held Double 52.6 = , Medium 42.1 -> 42.3, Hard 24.0 -> 24.4, Extreme 14.2 -> 14.6). */
export const DRAW_CAL = { 2: -0.020, 3: -0.013, 4: -0.004, 5: -0.007, 6: 0.002 };
export const DRAW_CAL_SRC = new Set(['Betfair Exchange', 'market average']);
export function drawCal(key, p, src) {
  if (key !== '1X2:D' || !DRAW_CAL_SRC.has(src) || !Number.isFinite(p)) return p;
  return p + (DRAW_CAL[Math.min(19, Math.floor(p * 20))] || 0);
}

/**
 * Every leg of one match with an offered price, each with its final probability.
 * ctx: { match, summary, sharp ({x12, over25, src}), pm ({offers, x12, over25}), fpl, elo (ClubElo list),
 *        weather ({wind, rain, snow} at kickoff, optional), learned (loadLearned() result, optional) }
 */
export function analyseMatch(ctx) {
  const { summary } = ctx;
  let m = ctx.match;
  const lg = summary?.header?.league?.name;
  if (m.league.order === 999 && lg) m = { ...m, league: { ...m.league, name: lg } }; // a competition LEAGUES doesn't list
  const st = summary ? teamStats(summary, m) : null;
  const espn = summary ? espnOffers(summary) : [];
  const pm = ctx.pm || { offers: [], x12: null, over25: null };
  const offers = bestOffers([...espn, ...pm.offers]);
  if (!offers.size) return null;

  // sharp base: football-data (Betfair, then average) > Polymarket > Bet365 / DraftKings, all de-vigged
  let x12 = ctx.sharp?.x12 || null, src = ctx.sharp?.x12Src || null;
  let over25 = ctx.sharp?.over25 ?? null;
  if (!x12 && pm.x12) { x12 = pm.x12; src = 'Polymarket'; }
  if (over25 == null && pm.over25 != null) over25 = pm.over25;
  const quote = (key, s) => espn.find((o) => o.key === key && o.src === s)?.odds;
  for (const s of ['Bet365', 'DraftKings']) {
    if (!x12) { const v = devig([quote('1X2:H', s), quote('1X2:D', s), quote('1X2:A', s)]); if (v) { x12 = v; src = s; } }
    if (over25 == null) { const v = devig([quote('OU:2.5:O', s), quote('OU:2.5:U', s)]); if (v) over25 = v[0]; }
  }
  if (!x12) return null;

  // stats model (The Open Model): ClubElo when we have it, else ratings from the table and form
  const inj = m.league.id === 700 && ctx.fpl ? { home: teamAbsences(ctx.fpl, m.home.name), away: teamAbsences(ctx.fpl, m.away.name) } : { home: null, away: null };
  const eH = eloFor(ctx.elo, m.home.name), eA = eloFor(ctx.elo, m.away.name);
  let rH = eH, rA = eA, ratingSrc = 'ClubElo';
  if (rH == null || rA == null) { rH = pseudoElo(st?.home); rA = pseudoElo(st?.away); ratingSrc = 'table and form'; }
  const hasModel = rH != null && rA != null;
  const tp = st ? tempo(st) : 1;
  let model = null, modelNoInj = null;
  if (hasModel) {
    const base = xgFromRatings(rH, rA);
    modelNoInj = marketsFromXg(base.lambda * tp, base.mu * tp);
    const adj = xgFromRatings(rH - injuryElo(inj.home?.missing), rA - injuryElo(inj.away?.missing));
    model = marketsFromXg(adj.lambda * tp, adj.mu * tp);
  }

  const fit = fitXg(x12, over25, hasModel ? model.xgHome + model.xgAway : 2.6);
  const mkt = marketsFromXg(fit.lambda, fit.mu);
  const mv = summary ? lineMoves(summary) : null;

  const legs = [];
  for (const [key, off] of offers) {
    if (!marketAllowed(key)) continue;
    if (key.startsWith('H2OU:') && !h2Ok(ctx.h2)) continue;
    const pM = drawCal(key, legProb(key, mkt), src); // v24: draw calibration (market and final chance both)
    if (pM == null) continue;
    const pS = model ? legProb(key, model) : null;
    const pS0 = modelNoInj ? legProb(key, modelNoInj) : null;
    const injury = pS != null && pS0 != null ? 0.3 * (pS - pS0) : 0;
    const move = moveToward(key, mv);
    const weather = weatherNudge(key, ctx.weather);
    const learn = learnedAdj(ctx.learned, key, r2(off.odds));
    let p = pS != null ? W_MARKET * pM + W_MODEL * pS : pM;
    p = Math.max(0.01, Math.min(0.99, p + injury + lineNudge(move) + weather + learn));
    legs.push({
      key, odds: r2(off.odds), src: off.src,
      prob: p, market: pM, model: pS, injury, move, weather, learn,
      ev: p * off.odds - 1,
    });
  }
  return { match: m, legs, st, inj, h2: ctx.h2 || null, wx: ctx.weather || null, sharpSrc: src, ratingSrc: hasModel ? ratingSrc : null, xg: [fit.lambda, fit.mu] };
}

/* ---------- reasons ---------- */

const pct = (p) => `${Math.round(p * 100)}%`;
const ord = (n) => { const t = n % 100, u = n % 10; return `${n}${t >= 11 && t <= 13 ? 'th' : u === 1 ? 'st' : u === 2 ? 'nd' : u === 3 ? 'rd' : 'th'}`; };

/** One short line explaining a leg from the stats behind it. */
export function reasonFor(leg, a) {
  const m = a.match, st = a.st;
  const [k, x, y] = leg.key.split(':');
  const bits = [];
  const form = (s, name) => (s?.n ? `${name} ${s.w}W ${s.d}D ${s.l}L in last ${s.w + s.d + s.l}` : '');
  const table = () => (st?.home.rank && st?.away.rank ? `${ord(st.home.rank)} v ${ord(st.away.rank)} in the table` : '');
  // how many of each side's last games would have landed this leg
  const hits = (label, test) => {
    if (!st?.home.n || !st?.away.n) return '';
    const c = (s) => s.scores.filter(test).length;
    return `${label} in ${c(st.home)}/${st.home.n} ${m.home.short} and ${c(st.away)}/${st.away.n} ${m.away.short} games`;
  };
  if (k === '1X2' && x === 'D') { bits.push(table()); if (st?.h2h.n) bits.push(`${st.h2h.draws} draw${st.h2h.draws === 1 ? '' : 's'} in last ${st.h2h.n} recent meetings`); } // table first, H2H secondary
  else if (k === '1X2' || k === 'DNB' || k === 'AH' || (k === 'DC' && x !== '12')) {
    const home = k === 'DC' ? x === '1X' : k === 'AH' ? y === 'H' : x === 'H';
    bits.push(form(home ? st?.home : st?.away, home ? m.home.short : m.away.short));
    bits.push(table());
  } else if (k === 'DC') { bits.push(table()); if (st?.h2h.n) bits.push(`${st.h2h.n - st.h2h.draws} of last ${st.h2h.n} recent meetings had a winner`); }
  else if (k === 'OU') {
    const line = Number(x);
    bits.push(hits(`${y === 'O' ? 'Over' : 'Under'} ${x}`, (g) => (g.f + g.a > line) === (y === 'O')));
  } else if (k === 'BTTS') bits.push(hits(x === 'Y' ? 'Both scored' : 'A clean sheet', (g) => (g.f > 0 && g.a > 0) === (x === 'Y')));
  else if (k === 'H2OU' && a.h2) {
    const s = (t) => `${Math.round((100 * t.second) / t.goals)}%`;
    if (h2Form(a.h2)) bits.push(`2nd half goals: ${s(a.h2.home)} in ${m.home.short} games, ${s(a.h2.away)} in ${m.away.short} games`);
    if (h2Meet(a.h2)) bits.push(`${s(a.h2.h2h)} of goals after half-time in last ${a.h2.h2h.n} meetings`);
  } else if (k === 'H1OU' && st?.home.n && st?.away.n) {
    const g = (s) => ((s.gf + s.ga) / s.n).toFixed(1);
    bits.push(`${m.home.short} games avg ${g(st.home)} goals, ${m.away.short} ${g(st.away)}`);
  }
  for (const [side, t] of [['home', m.home], ['away', m.away]]) {
    const names = a.inj[side]?.names || [];
    if (names.length) bits.push(`${t.short}: ${names.join(', ')}`);
  }
  if (leg.weather) bits.push(wxNote(a.wx));
  if (Math.abs(leg.move) >= 0.015) bits.push(leg.move > 0 ? 'line moving our way' : 'line moving against');
  bits.push(`market ${pct(leg.market)}${leg.model != null ? `, model ${pct(leg.model)}` : ''}`);
  return bits.filter(Boolean).join(' · ');
}

/* ---------- selection ---------- */

/** Best-first order: final probability, then edge, then the bigger league, then a daily seeded tie-break. */
export function legOrder(seed) {
  return (x, y) => (Math.abs(y.prob - x.prob) > P_TIE ? y.prob - x.prob : 0)
    || (y.ev - x.ev)
    || (x.leagueOrder - y.leagueOrder)
    || (hash32(`${seed}|${x.matchId}|${x.key}`) - hash32(`${seed}|${y.matchId}|${y.key}`));
}

/**
 * Quality steps, strictest first. A tier takes its pair from the first step that can fill it with two legs, so a
 * thin day relaxes quality inside the tier's own odds range instead of shipping fewer legs.
 *   0 reliable league, EV >= QUALITY_EV, line not moving against us, stats model not clearly against the market
 *   1 reliable league, EV >= MIN_EV
 *   2 any league, the step-0 checks
 *   3 any league, EV >= MIN_EV
 *   4 any league, EV >= MIN_EV, no per-leg band (the pair total still inside the tier's range)
 *   5 as 4 with EV >= LAST_EV (staying inside the range beats a better price)
 *   6 EV >= MIN_EV, the pair whose total is nearest the range (only when nothing fits it)
 *   7 EV >= LAST_EV, nearest the range; a leg priced worse than that is never used
 */
export const QUALITY_STEPS = 8;
export const LAST_EV = -0.08;
const NEAREST_FROM = 6;
export function legPasses(l, step, maxEv = MAX_EV) {
  if (step === 5 || step === 7) return l.ev >= LAST_EV && l.ev <= maxEv;
  if (step >= 4) return l.ev >= MIN_EV && l.ev <= maxEv;
  if (step <= 1 && !l.reliable) return false;
  if (step === 1 || step === 3) return l.ev >= MIN_EV && l.ev <= maxEv;
  return l.ev >= QUALITY_EV && l.ev <= maxEv && (l.move || 0) >= -MAX_MOVE_AGAINST && (l.model == null || l.model >= l.market - MAX_MODEL_GAP);
}
const RELAX_NOTE = ['', 'thin day: price or line check relaxed', 'thin day: smaller league', 'thin day: smaller league, price check relaxed', 'thin day: safest legs left', 'thin day: safest legs left, weaker price', 'thin day: nearest odds to the range', 'thin day: nearest odds, weaker price'];

/**
 * Pick exactly LEGS_PER_TIER (2) legs per tier, from two different matches, with the pair's total odds inside the
 * tier's range and each leg inside the tier's per-leg band. Inside a quality step the pair with the highest joint
 * probability wins (the safest way to reach the tier's odds); within P_TIE of it the higher edge, then two
 * competitions, then two kick-off times, then the daily seed. Tiers go Double to Extreme; a match another tier already
 * uses is taken only when no pair of unused matches exists at that quality step (never twice in one tier).
 * v16 hard rule: the identical pick (same match + same market key) is never used in two tiers of one day.
 * Each tier reports the step it used (`quality`, 0 = every check) and `short` (legs missing; 0 when full).
 */
// combo-lib v17 (2026-12-31, owner: the pool was too narrow; 2026-12-30 lost all four tiers with 6 of 8 legs from one
// league, two matches in two tiers each and the Double filled on a relaxed step). Every tier is still filled every
// day (owner 2026-12-31: never leave a tier empty), but in this order, strictest first; a tier takes the first rung
// that gives it a pair (2 legs, 2 matches, total in range, each leg in the per-leg band unless the rung says not):
//   A  strict legs (quality steps 0 then 2), matches no other tier uses today, at most MAX_LEAGUE_LEGS (2) legs from
//      one competition across the day
//   B  as A, with a tennis leg allowed in the tiers where it was backtested (OTHER_TIERS: Double, Medium, Hard)
//   C  as A, but a match another tier already uses may come back with a DIFFERENT, LOW-CORRELATION market
//      (LOW_CORR: |phi| <= 0.10 between the two outcomes on 23,386 matches, e.g. home win + under 3.5, never
//      over 2.5 + BTTS); the identical pick is never in two tiers
//   D  as C without the league cap
//   E  relaxed quality levels 3..7 (v14), each tried as A, then C, then D. The Double tier never goes below the fair
//      price at any rung (EV >= 0, TIERS[0].fairFloor): its relaxed levels may only loosen the model / form checks
//   F  no per-leg band (the pair total still inside the tier's range), nothing clearly against each leg
//      (noContrary; Double EV >= 0), shared matches as in C
//   G  only on a slate too small for anything above (two or three matches): a used match with any other market
//      family (never the identical pick), nothing clearly against it, Double still EV >= 0; marked on the leg
//   H  (non-strict test tiers only, never in production) the pair whose total is nearest to the range. A production
//      tier never shows a total outside its range: in the backtest a nearest-total Double averaged 4.07 odds
// gatherCombo then widens the window to the next 09:30 UTC start if a tier is still short. Each tier reports `fill`
// (the rung) and `quality` (the check level), a shared match is marked on its leg. README "v17".
// combo-lib v18 (2026-12-31, owner): the pool is the matches Polymarket lists (combo-data gatherCombo / pmFixtures);
// a Polymarket-only match has no form or model, so legSupport fails and it can only reach relaxed level 7, F and G.
// Grading ESPN -> LiveScore -> Polymarket resolution (scripts/combo-daily.mjs legFinal). README "v18".
export const ONE_TIER_PER_MATCH = true;
export const MAX_LEAGUE_LEGS = 2;
/** v22 (owner 2027-01-01: use the whole market menu, BTTS was 11 of 24 legs Dec 29-31): selectCombo({ marketCap: n })
 *  allows at most n of the day's legs (all tiers together) from one market family (BTTS, OU, H1OU, 1X2, DC, AH ...),
 *  on every rung (G may break it only when nothing else fills the tier); capSkip = tier ids it ignores, capFams = only
 *  these families. OFF in production (MARKET_CAP = 0): no variant in scripts/backtest/v22.mjs kept every tier's hit rate
 *  on train and held out (README "v22"). Turn on only when a backtest passes. */
export const MAX_MARKET_LEGS = 2;
export const MARKET_CAP = 0;
export const MARKET_CAP_SKIP = [];
/** v22 (owner): a combo day's picks kick off in [09:30 UTC, 02:30 UTC next day] = 13:00 to 06:00 Tehran. selectCombo
 *  drops any match outside it, whatever pool it is handed (the 2026-12-31 combo had 09:30 / 13:30 Tehran legs). */
export function pickWindow(id) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(id || ''))) return null;
  const [y, m, d] = String(id).split('-').map(Number);
  return { start: Date.UTC(y, m - 1, d, PUBLISH_UTC.h, PUBLISH_UTC.m), end: Date.UTC(y, m - 1, d + 1, PICKS_END_UTC.h, PICKS_END_UTC.m) };
}
export const inPickWindow = (kickoff, id) => { const w = pickWindow(id); return !w || !Number.isFinite(kickoff) || (kickoff >= w.start && kickoff <= w.end); };
export const REUSE_MAX_CORR = 0.10;
/** Market pairs whose outcomes on the same match are nearly independent (|phi| <= REUSE_MAX_CORR over football-data
 *  2023-24 to 2026-27, 23,386 matches; scripts/backtest/v17.mjs). Only these may share a match across two tiers. */
export const LOW_CORR = new Set(["1X2:A|BTTS:N", "1X2:A|BTTS:Y", "1X2:A|H1OU:0.5:O", "1X2:A|H1OU:0.5:U", "1X2:A|H1OU:1.5:O", "1X2:A|H1OU:1.5:U", "1X2:A|H2OU:1.5:O", "1X2:A|OU:1.5:O", "1X2:A|OU:1.5:U", "1X2:A|OU:3.5:O", "1X2:A|OU:3.5:U", "1X2:D|OU:1.5:O", "1X2:D|OU:1.5:U", "1X2:D|OU:3.5:O", "1X2:D|OU:3.5:U", "1X2:H|H1OU:1.5:O", "1X2:H|H1OU:1.5:U", "1X2:H|H2OU:1.5:O", "1X2:H|OU:1.5:O", "1X2:H|OU:1.5:U", "1X2:H|OU:3.5:O", "1X2:H|OU:3.5:U", "BTTS:N|DC:1X", "BTTS:Y|DC:1X", "DC:12|OU:1.5:O", "DC:12|OU:1.5:U", "DC:12|OU:3.5:O", "DC:12|OU:3.5:U", "DC:1X|H1OU:0.5:O", "DC:1X|H1OU:0.5:U", "DC:1X|H1OU:1.5:O", "DC:1X|H1OU:1.5:U", "DC:1X|H2OU:1.5:O", "DC:1X|OU:1.5:O", "DC:1X|OU:1.5:U", "DC:1X|OU:3.5:O", "DC:1X|OU:3.5:U", "DC:X2|H1OU:1.5:O", "DC:X2|H1OU:1.5:U", "DC:X2|H2OU:1.5:O", "DC:X2|OU:1.5:O", "DC:X2|OU:1.5:U", "DC:X2|OU:3.5:O", "DC:X2|OU:3.5:U", "H1OU:0.5:O|H2OU:1.5:O", "H1OU:0.5:U|H2OU:1.5:O", "H1OU:1.5:O|H2OU:1.5:O", "H1OU:1.5:U|H2OU:1.5:O"]);
export const lowCorr = (k1, k2) => fam(k1) !== fam(k2) && LOW_CORR.has([String(k1), String(k2)].sort().join('|'));
export const FILL_TEXT = {
  A: '', B: '', C: 'Shared match: a different, low-correlation market of a match another tier uses',
  D: 'Shared match (low-correlation market), league limit lifted', E: '', F: 'Thin day: per-leg odds band lifted (pair total still in range)',
  G: 'Thin day: too few matches, a match is shared with a different market',
  H: 'Thin day: no pair reaches this range; the nearest total is shown',
};
export const SHARED_NOTE = 'shared match, different low-correlation market';
export const SHARED_G_NOTE = 'thin day: shared match, different market';
/** v23: selectCombo = one greedy pass over the tiers (selectOnce); with 3-leg tiers a thin slate can dead-end (an early
 *  tier takes the last market a later tier needed), so when a tier comes out empty the pass is re-run with that tier
 *  first, and the result with fewer empty tiers is kept (ties keep the normal order). Output is always in tier order. */
export function selectCombo(analyses, opts = {}) {
  const out = selectOnce(analyses, opts);
  if (opts.legacy || opts.relax === false || (opts.perTier ?? LEGS_PER_TIER) < 3) return out;
  const tiers = opts.tiers || TIERS;
  const emptyOf = (r) => r.filter((t) => !t.legs.length).length;
  let best = out;
  for (const id of out.filter((t) => !t.legs.length).map((t) => t.id)) {
    const order = [tiers.find((t) => t.id === id), ...tiers.filter((t) => t.id !== id)];
    const r = selectOnce(analyses, { ...opts, tiers: order });
    if (emptyOf(r) < emptyOf(best)) best = tiers.map((t) => r.find((x) => x.id === t.id));
  }
  return best;
}
function selectOnce(analyses, { seed, tiers = TIERS, perTier = LEGS_PER_TIER, by = PAIR_BY, maxEv = MAX_EV, day = seed, otherFrom = OTHER_FROM, otherTiers = OTHER_TIERS, support = legSupport, relax = true, oneMatch = ONE_TIER_PER_MATCH, leagueCap = MAX_LEAGUE_LEGS, markets = ALLOWED_MARKETS, legacy = false, marketCap = MARKET_CAP, capSkip = MARKET_CAP_SKIP, capFams = null, window = null, famCaps = null, mixNeed = null, mixTier = null, famTiers = null } = {}) {
  const all = [], others = [];
  for (const a of analyses) {
    if (!a) continue;
    if (window && !inPickWindow(a.match?.kickoff, window)) continue; // v22: 13:00-06:00 Tehran only, firm (window = combo day id)
    const sport = a.sport || 'football';
    const reliable = isReliable(a.match.league, sport);
    for (const l of a.legs) {
      if (!(l.odds > 1) || !Number.isFinite(l.prob)) continue;
      const leg = () => ({ ...l, matchId: a.match.id, leagueOrder: a.match.league.order ?? 99, leagueKey: a.match.league.id || a.match.league.name, sport, reliable, a });
      if (sport !== 'football') { if (OTHER_MARKETS.has(l.key)) others.push(leg()); continue; } // v11: gated, never in the football pool
      if (!markets.has(String(l.key || ''))) continue; // owner's market whitelist (v10, widened v17)
      if (l.key.startsWith('H2OU:') && !h2Ok(a.h2)) continue;
      all.push(leg());
    }
  }
  all.sort(legOrder(seed));
  others.sort(legOrder(seed));
  if (legacy) return selectLegacy(all, others, { seed, tiers, perTier, by, maxEv, day, otherFrom, otherTiers, support, relax });
  const allLegs = all, otherLegs = others;
  const usedKeys = new Map(), usedFam = new Set(), usedLeg = new Set(), lgCount = new Map(), famCount = new Map();
  // v22: no market family above marketCap legs across the day's tiers (every rung)
  let curTier = null;
  // v23: per-family caps across the whole day (BTTS 1, others 3), every rung; the BTTS cap is never broken
  const capOf = (f) => (famCaps ? (famCaps[f] ?? famCaps['*'] ?? Infinity) : Infinity);
  const famCapOk = (legs, only = null) => {
    if (!famCaps) return true;
    const c = new Map();
    for (const l of legs) c.set(fam(l.key), (c.get(fam(l.key)) || 0) + 1);
    for (const [k, v] of c) if ((!only || only.includes(k)) && (famCount.get(k) || 0) + v > capOf(k)) return false;
    return true;
  };
  const hardOk = famCaps ? (legs) => famCapOk(legs, ['BTTS']) : null;
  const famOk = (legs) => {
    if (!famCapOk(legs)) return false;
    if (!marketCap || (curTier && capSkip.includes(curTier))) return true;
    const c = new Map();
    for (const l of legs) if (!capFams || capFams.includes(fam(l.key))) c.set(fam(l.key), (c.get(fam(l.key)) || 0) + 1);
    for (const [k, v] of c) if ((famCount.get(k) || 0) + v > marketCap) return false;
    return true;
  };
  const legId = (l) => `${l.matchId}|${l.key}`;
  const fresh = (l) => !usedKeys.has(l.matchId);
  // C/D: a used match only with a market of low correlation to every pick already on it
  const shareable = (l) => !usedKeys.has(l.matchId) || (l.sport === 'football' && usedKeys.get(l.matchId).every((k) => lowCorr(k, l.key)));
  const capOk = (legs) => {
    if (!famOk(legs)) return false;
    if (!leagueCap) return true;
    const c = new Map();
    for (const l of legs) c.set(l.leagueKey, (c.get(l.leagueKey) || 0) + 1);
    for (const [k, v] of c) if ((lgCount.get(k) || 0) + v > leagueCap) return false;
    return true;
  };
  return tiers.map((t) => {
    curTier = t.id;
    const n = Math.max(1, perTier);
    const floor = (l) => !t.fairFloor || (Number.isFinite(l.ev) && l.ev >= -1e-9);
    // v23: a family may be kept to some tiers (FAM_TIERS: the day's one BTTS slot belongs to the tier it helps most)
    const famHere = (l) => !famTiers || !famTiers[fam(l.key)] || famTiers[fam(l.key)].includes(t.id);
    const avail = allLegs.filter((l) => !usedLeg.has(legId(l)) && famHere(l));
    const tierLegs = t.fairPm ? fairPmLegs(avail, t.fairPm, seed) : avail;
    const strictPool = (step) => tierLegs.filter((l) => sportLegOk(l.sport, l.odds) && legPasses(l, step, maxEv) && inLegBand(l.odds, t) && (!t.strict || strictLegOk(l, t, support)) && floor(l));
    // modes: fresh + cap (A), shared + cap (C), shared, no cap (D)
    const MODES = [{ f: oneMatch ? fresh : shareable, cap: true, id: 'A' }, { f: shareable, cap: true, id: 'C' }, { f: shareable, cap: false, id: 'D' }];
    // v23: while the day has no match-result / double-chance leg yet, first look for a set that holds one
    const hasMix = !!mixNeed && [...famCount.keys()].some((f) => mixNeed.includes(f));
    const wantMix = !!mixNeed && !hasMix && (!mixTier || mixTier.includes(t.id));
    const mixFn = (legs) => legs.some((l) => mixNeed.includes(fam(l.key)));
    const cascade = (needMix) => {
    const andMix = (need) => (needMix ? (legs) => mixFn(legs) && (!need || need(legs)) : need);
    const pick = (pool, mode, need = null) => {
      const p = pool.filter(mode.f);
      return bestSet(p, t, n, seed, false, by, null, andMix(need), usedFam, mode.cap ? capOk : famOk);
    };
    let got = null;
    const tryRung = (pools, modes, rung, q) => {
      for (const mode of modes) {
        for (const { pool, step } of pools) {
          const m = pick(pool, mode);
          if (m) { got = { ...m, step: q ?? step, fill: mode.id === 'A' ? rung : mode.id }; return true; }
        }
      }
      return false;
    };
    const strictSteps = (t.strict ? STRICT_STEPS : [0, 1, 2, 3]).map((step) => ({ step, pool: strictPool(step) }));
    // A: strict, fresh matches, league cap
    tryRung(strictSteps, [MODES[0]], 'A');
    // B: strict + a backtested tennis leg (fresh, cap)
    const sports = n >= 2 ? otherSports(day, t.id, { from: otherFrom, tiers: otherTiers }) : [];
    let mixed = false;
    if (!got && sports.length) {
      const ok = otherLegs.filter((l) => !usedLeg.has(legId(l)) && sports.includes(l.sport) && otherLegOk(l, t) && floor(l));
      const has = (legs) => legs.some((l) => l.sport !== 'football');
      for (const { step, pool } of strictSteps) {
        const m = ok.length ? pick([...ok, ...pool], MODES[0], has) : null;
        if (m) { got = { ...m, step, fill: 'B' }; mixed = true; break; }
      }
    }
    // C, D: strict, a used match with a different low-correlation market
    if (!got) tryRung(strictSteps, MODES.slice(1), 'C');
    // E: relaxed quality levels (Double never below fair)
    if (!got && t.strict && relax) {
      for (const lv of RELAX_LEVELS) {
        const base = tierLegs.filter((l) => sportLegOk(l.sport, l.odds) && l.ev <= maxEv && relaxedLegOk(l, t, lv, support) && floor(l));
        if (tryRung([{ step: lv, pool: base.filter((l) => l.reliable) }, { step: lv, pool: base }], MODES, 'E')) { if (got.fill !== 'E') got.fill = `E${got.fill}`; break; }
      }
    }
    // F: last resort, no per-leg band, nothing clearly against each leg, shared matches allowed
    if (!got && relax) {
      const base = tierLegs.filter((l) => sportLegOk(l.sport, l.odds) && l.ev <= maxEv && noContrary(l) && floor(l));
      for (const mode of MODES) { const m = pick(base, mode); if (m) { got = { ...m, step: 8, fill: 'F' }; break; } }
    }
    // G: only when nothing above fits (a slate of two or three matches): a used match with any other market family,
    // never the identical pick, still never below fair in the Double; marked on the leg
    if (!got && relax) {
      const other = (l) => !usedKeys.has(l.matchId) || (l.sport === 'football' && usedKeys.get(l.matchId).every((k) => fam(k) !== fam(l.key)));
      const base = tierLegs.filter((l) => sportLegOk(l.sport, l.odds) && l.ev <= maxEv && noContrary(l) && floor(l));
      // the market cap holds here too; only a slate with no capped pair at all may break it (no tier is ever empty, v14)
      const m = bestSet(base.filter(other), t, n, seed, false, by, null, andMix(null), usedFam, famOk) || bestSet(base.filter(other), t, n, seed, false, by, null, andMix(null), usedFam, hardOk);
      if (m) got = { ...m, step: 8, fill: 'G' };
      // H: no pair reaches the tier's range at all: the pair whose total is nearest to it (marked)
      const h = got || t.strict ? null : bestSet(base.filter(other), t, n, seed, true, by, null, andMix(null), usedFam, famOk);
      if (h) got = { ...h, step: 9, fill: 'H' };
    }
    return { got, mixed };
    };
    // the mix set is taken when it fills the tier at a rung no weaker than the plain cascade (else the plain one)
    const RANK = (g) => (!g ? 99 : 'ABCDEFGH'.indexOf(String(g.fill).slice(0, 1)));
    const plain = cascade(false);
    const withMix = wantMix ? cascade(true) : null;
    const chosen = withMix?.got && RANK(withMix.got) <= RANK(plain.got) ? withMix : plain;
    const { got, mixed } = chosen;
    const picks = got ? got.legs : [];
    const sharedIds = new Set(picks.filter((l) => usedKeys.has(l.matchId)).map((l) => l.matchId));
    for (const l of picks) {
      if (!usedKeys.has(l.matchId)) usedKeys.set(l.matchId, []);
      usedKeys.get(l.matchId).push(l.key);
      usedFam.add(fam(l.key)); famCount.set(fam(l.key), (famCount.get(fam(l.key)) || 0) + 1); usedLeg.add(legId(l)); lgCount.set(l.leagueKey, (lgCount.get(l.leagueKey) || 0) + 1);
    }
    const step = got ? got.step : null;
    const relaxed = t.strict && step >= 3;
    const strictOk = (l) => legPasses(l, 0, maxEv) && strictLegOk(l, t, support);
    const note = (l) => [relaxed && !strictOk(l) ? relaxLegNote(l, t) : '', sharedIds.has(l.matchId) ? (got.fill === 'G' ? SHARED_G_NOTE : SHARED_NOTE) : '', got?.fill === 'F' && !inLegBand(l.odds, t) ? 'outside the per-leg band' : ''].filter(Boolean).join(' · ');
    const legs = picks.map((l) => outLeg(l, note(l)));
    const total = legs.reduce((p, l) => p * l.odds, 1);
    const prob = legs.reduce((p, l) => p * l.prob, 1);
    const fillText = got ? (FILL_TEXT[String(got.fill).slice(-1)] || '') : '';
    const relaxedText = [relaxed && step < 8 ? RELAX_TEXT[step] : '', fillText].filter(Boolean).join(' · ');
    return {
      id: t.id, name: t.name, lo: t.lo, hi: t.hi, range: 'total', ...(n !== LEGS_PER_TIER ? { n, legLo: t.legLo, legHi: t.legHi } : {}), legs,
      total: legs.length ? r2(total) : null, prob: legs.length ? Math.round(prob * 1000) / 1000 : null,
      short: legs.length < n ? n - legs.length : 0, quality: step, ...(got ? { fill: got.fill } : {}),
      ...(relaxedText ? { relaxed: relaxedText } : {}), ...(mixed ? { mixed: true } : {}),
    };
  });
}

/** The v16 selection (before v17), kept for backtests: selectCombo(..., { legacy: true }). */
function selectLegacy(allLegs, otherLegs, { seed, tiers, perTier, by, maxEv, day, otherFrom, otherTiers, support, relax }) {
  const used = new Set(), usedFam = new Set(), usedLeg = new Set();
  const legId = (l) => `${l.matchId}|${l.key}`;
  return tiers.map((t) => {
    const n = Math.max(1, perTier);
    const all = allLegs.filter((l) => !usedLeg.has(legId(l)));
    const others = otherLegs.filter((l) => !usedLeg.has(legId(l)));
    let got = null;
    const tierLegs = t.fairPm ? fairPmLegs(all, t.fairPm, seed) : all;
    const footPool = (step) => tierLegs.filter((l) => sportLegOk(l.sport, l.odds) && legPasses(l, step, maxEv) && (step >= 4 || inLegBand(l.odds, t)) && (!t.strict || strictLegOk(l, t, support)));
    for (let step = 0; step < QUALITY_STEPS && !got; step++) {
      if (t.strict && !STRICT_STEPS.includes(step)) continue;
      const pool = footPool(step);
      got = bestSet(pool.filter((l) => !used.has(l.matchId)), t, n, seed, step >= NEAREST_FROM, by, null, null, usedFam)
        || bestSet(pool, t, n, seed, step >= NEAREST_FROM, by, null, null, usedFam);
      if (got) got.step = step;
    }
    if (t.strict && relax && !got) {
      for (const lv of RELAX_LEVELS) {
        const base = tierLegs.filter((l) => sportLegOk(l.sport, l.odds) && l.ev <= maxEv && relaxedLegOk(l, t, lv, support));
        for (const pool of [base.filter((l) => l.reliable), base]) {
          got = bestSet(pool.filter((l) => !used.has(l.matchId)), t, n, seed, false, by, null, null, usedFam) || bestSet(pool, t, n, seed, false, by, null, null, usedFam);
          if (got) break;
        }
        if (got) { got.step = lv; break; }
      }
    }
    const sports = t.strict || n !== 2 ? [] : otherSports(day, t.id, { from: otherFrom, tiers: otherTiers });
    if (sports.length) {
      const ok = others.filter((l) => sports.includes(l.sport) && otherLegOk(l, t));
      const has = (legs) => legs.some((l) => l.sport !== 'football');
      const last = Math.min(OTHER_STEPS - 1, got ? got.step : OTHER_STEPS - 1);
      for (let step = 0; step <= last && ok.length; step++) {
        const pool = [...ok, ...footPool(step)];
        const m = bestSet(pool.filter((l) => !used.has(l.matchId)), t, n, seed, false, by, null, has) || bestSet(pool, t, n, seed, false, by, null, has);
        if (!m) continue;
        if (!got || step < got.step || clearlyBetter(m, got)) got = { ...m, step };
        break;
      }
    }
    const picks = got ? got.legs : [];
    for (const l of picks) { used.add(l.matchId); usedFam.add(fam(l.key)); usedLeg.add(legId(l)); }
    const legs = picks.map((l) => outLeg(l, ''));
    return { id: t.id, name: t.name, lo: t.lo, hi: t.hi, range: 'total', legs, total: legs.length ? r2(legs.reduce((p, l) => p * l.odds, 1)) : null, prob: legs.length ? Math.round(legs.reduce((p, l) => p * l.prob, 1) * 1000) / 1000 : null, short: legs.length < n ? n - legs.length : 0, quality: got ? got.step : null };
  });
}

/** v14: which strict check a relaxed leg missed, in plain words (shown after its reason). */
export function relaxLegNote(l, t) {
  const bits = [];
  if (!(l.ev >= 0)) bits.push(`price ${Math.round(-l.ev * 1000) / 10}% under fair`);
  if (!l.fair && Number.isFinite(l.market) && l.prob < l.market - 1e-9) bits.push('chance just under the market');
  if (Number.isFinite(l.model) && Number.isFinite(l.market) && l.model < l.market - MODEL_TOL - 1e-9) bits.push(`model ${Math.round((l.market - l.model) * 1000) / 10} pts under the market`);
  if (hasForm(l) ? !formAgrees(l) : !(Number.isFinite(l.model) && Number.isFinite(l.market))) bits.push(hasForm(l) ? 'recent form mixed' : 'no form data');
  if (!l.reliable) bits.push('smaller league');
  return bits.length ? `relaxed: ${bits.join(', ')}` : 'relaxed';
}

/** v11: the mixed pair beats the football pair on joint chance beyond the tie margin, or inside the tie on value
 *  (EV more than 1 pt higher). Tie-breaks (leagues, kick-offs, seed) never let a non-football leg in. */
function clearlyBetter(m, f) {
  if (m.p > f.p + 2 * P_TIE * Math.max(m.p, f.p)) return true;
  if (f.p > m.p + 2 * P_TIE * Math.max(m.p, f.p)) return false;
  return m.ev > f.ev + 0.01;
}

/** Legs of a tier that reads a football leg priced by Polymarket at that price (t.fairPm = weight of the price, 1 = only
 *  it): prob = (1 - w) x ours + w x the price's chance, re-sorted. Other sports and other sources keep ours. */
export function fairPmLegs(all, w, seed) {
  return all.map((l) => {
    if (l.src !== 'Polymarket' || (l.sport || 'football') !== 'football' || !(l.odds > 1)) return l;
    const prob = (1 - w) * l.prob + w / l.odds;
    return { ...l, prob, ev: prob * l.odds - 1, fair: true };
  }).sort(legOrder(seed));
}

/** Best set of n legs from n different matches (n = 1, 2 or 3): highest joint probability with the total in range;
 *  `nearest` = ignore the range and take the set whose total is closest to it. Null when none. */
function bestSet(pool, t, n, seed, nearest, by, pattern = null, need = null, usedFam = NO_FAM, capOk = null) {
  const cand = pool.slice(0, POOL_CAP);
  const dist = (tot) => (tot < t.lo ? t.lo - tot : tot > t.hi ? tot - t.hi : 0);
  let best = null;
  const consider = (legs) => {
    if (pattern && !fitsPattern(legs, pattern)) return;
    if (need && !need(legs)) return;
    if (capOk && !capOk(legs)) return;
    const tot = legs.reduce((p, l) => p * l.odds, 1);
    if (!nearest && dist(r2(tot)) > 1e-9) return;
    const s = {
      legs, d: nearest ? dist(tot) : 0, p: legs.reduce((p, l) => p * l.prob, 1), ev: legs.reduce((p, l) => p * l.prob, 1) * tot - 1,
      lg: new Set(legs.map((l) => l.leagueKey)).size, ko: new Set(legs.map((l) => l.a.match.kickoff)).size,
      mk: new Set(legs.map((l) => fam(l.key))).size, fresh: legs.filter((l) => !usedFam.has(fam(l.key))).length,
      h: hash32(`${seed}|${t.id}|${legs.map((l) => `${l.matchId}|${l.key}`).sort().join(',')}`),
    };
    if (!best || better(s, best, by)) best = s;
  };
  if (n === 1) for (const l of cand) consider([l]);
  else if (n === 3) {
    // v23: three legs from three matches; the third leg's odds must bring the total into range (sorted, so pruned)
    const by3 = cand.map((l, i) => ({ l, i })).sort((x, y) => x.l.odds - y.l.odds);
    const odds = by3.map((x) => x.l.odds);
    const lower = (v) => { let a = 0, b = odds.length; while (a < b) { const m = (a + b) >> 1; if (odds[m] < v) a = m + 1; else b = m; } return a; };
    for (let i = 0; i < cand.length; i++) for (let j = i + 1; j < cand.length; j++) {
      const A = cand[i], B = cand[j];
      if (A.matchId === B.matchId) continue;
      const ab = A.odds * B.odds;
      const from = nearest ? 0 : lower(t.lo / ab - 0.006), to = nearest ? odds.length : lower(t.hi / ab + 0.006 + 1e-12);
      for (let q = from; q < to; q++) {
        const { l: C, i: k } = by3[q];
        if (k <= j || C.matchId === A.matchId || C.matchId === B.matchId) continue;
        consider([A, B, C]);
      }
    }
  } else {
    for (let i = 0; i < cand.length; i++) for (let j = i + 1; j < cand.length; j++) {
      if (cand[i].matchId === cand[j].matchId) continue;
      consider([cand[i], cand[j]]);
    }
  }
  return best ? { legs: best.legs, p: best.p, ev: best.ev } : null;
}

/** v15 (owner 2026-12-30: never lock onto one market): market family of a leg key (BTTS, OU, H1OU, 1X2, ...). */
export const fam = (key) => String(key).split(':')[0];
const NO_FAM = new Set();
function better(x, y, by) {
  if (Math.abs(x.d - y.d) > 1e-9) return x.d < y.d;
  // v15: a pair from two different markets beats a same-market pair; then legs in markets earlier tiers did not use
  if ((x.mk || 0) !== (y.mk || 0)) return x.mk > y.mk;
  if ((x.fresh || 0) !== (y.fresh || 0)) return x.fresh > y.fresh;
  if (by === 'ev' && Math.abs(x.ev - y.ev) > 0.01) return x.ev > y.ev;
  if (Math.abs(x.p - y.p) > 2 * P_TIE * Math.max(x.p, y.p)) return x.p > y.p; // joint chances within 1% (relative) tie
  if (Math.abs(x.ev - y.ev) > 1e-9) return x.ev > y.ev;
  if (x.lg !== y.lg) return x.lg > y.lg;
  if (x.ko !== y.ko) return x.ko > y.ko;
  return x.h < y.h;
}

const withNote = (reason, note) => (note ? [reason, note].filter(Boolean).join(' · ') : reason);
const r3 = (x) => (Number.isFinite(x) ? Math.round(x * 1000) / 1000 : 0);

function outLeg(l, note = '') {
  const m = l.a.match;
  return {
    matchId: m.id, league: m.league.name, home: m.home.name, away: m.away.name, homeShort: m.home.short, awayShort: m.away.short,
    kickoff: m.kickoff, key: l.key, market: marketName(l.key), pick: legLabel(l.key, m.home.short, m.away.short),
    odds: l.odds, src: l.src, prob: Math.round(l.prob * 1000) / 1000, ev: Math.round(l.ev * 1000) / 1000,
    reason: withNote(l.reason ?? reasonFor(l, l.a), note),
    ...(l.a.sharpSrc ? { basis: l.a.sharpSrc } : {}),
    // the parts of prob, kept so the weekly learning step can tell which signals helped; f = info-only factors
    sig: { market: r3(l.market), injury: r3(l.injury), weather: r3(l.weather), line: r3(lineNudge(l.move || 0)), learn: r3(l.learn), ...(l.f && Object.keys(l.f).length ? { f: l.f } : {}) },
    ...(m.source === 'polymarket' ? { source: 'polymarket' } : {}),
    ...(Array.isArray(m.pmEvents) && m.pmEvents.length ? { pmEvents: m.pmEvents } : {}),
    ...(l.a.sport && l.a.sport !== 'football' ? { sport: l.a.sport, ...(m.path ? { path: m.path } : {}), ...(m.espnId ? { espnId: m.espnId } : {}), ...(m.date ? { date: m.date } : {}) } : {}),
  };
}

/**
 * The combo day: a new combo is published every day at 09:30 UTC
 * and covers kickoffs until 09:30 UTC the next day. id = the UTC date the window starts on.
 */
export const PUBLISH_UTC = { h: 9, m: 30 };
/** Picks only use games kicking off before 02:30 UTC next day (owner, 2026-12-27). */
export const PICKS_END_UTC = { h: 2, m: 30 };
/** Day 1 of the public record (owner, 2026-12-29: the strategy changed to 2-leg tiers, so the 2026-12-27 trial and
 * the 2026-12-28 combo are both retired). Earlier days are never
 *  published, graded, listed or learned from. */
export const FIRST_DAY = '2026-12-29';
export const isLive = (id) => typeof id === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(id) && id >= FIRST_DAY;
/** Day number counted from FIRST_DAY = Day 1, or null before it. */
export function dayNumber(id) {
  if (!isLive(id)) return null;
  const d = Math.round((Date.parse(`${id}T12:00:00Z`) - Date.parse(`${FIRST_DAY}T12:00:00Z`)) / 864e5);
  return Number.isFinite(d) ? d + 1 : null;
}
/** "Day 3 · Wed 30 Dec 2026" (plain label before Day 1). */
export const dayTitleLabel = (id, label) => { const n = dayNumber(id); const l = label || dayLabel(id); return n ? `Day ${n} · ${l}` : l; };

/** /api/combo before the day's file lands: no tiers, the day it is for and when it is due (ms). */
export function notPublished(now) {
  const cd = comboDay(now);
  const first = Date.UTC(Number(FIRST_DAY.slice(0, 4)), Number(FIRST_DAY.slice(5, 7)) - 1, Number(FIRST_DAY.slice(8, 10)), PUBLISH_UTC.h, PUBLISH_UTC.m);
  const live = isLive(cd.id);
  return { v: 1, published: false, date: live ? cd.id : FIRST_DAY, firstDay: FIRST_DAY, day: dayNumber(live ? cd.id : FIRST_DAY), publishAt: live ? cd.start : first };
}

export function comboDay(now) {
  const d = new Date(now);
  let start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), PUBLISH_UTC.h, PUBLISH_UTC.m);
  if (now < start) start -= 86400e3;
  const picksEnd = Date.UTC(new Date(start).getUTCFullYear(), new Date(start).getUTCMonth(), new Date(start).getUTCDate() + 1, PICKS_END_UTC.h, PICKS_END_UTC.m);
  return { id: utcDate(start), start, end: start + 86400e3, picksEnd };
}

/** Matches the combo may use: not started, kicking off after `now` and before `end`, not postponed. */
export function eligible(m, now, end = now + WINDOW_MS) {
  return m.state === 'pre' && m.kickoff > now && m.kickoff < end && !/POSTPONED|CANCELED|CANCELLED|ABANDONED|DELAYED/.test(m.statusName || '');
}

/* ---------- grading and track record ---------- */

/** "2026-12-27" -> "Sun 27 Dec 2026" (the combo day's own date, not the reader's). */
export function dayLabel(id) {
  const t = Date.parse(`${id}T12:00:00Z`);
  if (!Number.isFinite(t)) return id;
  const f = (o) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...o }).format(t);
  return `${f({ weekday: 'short' })} ${f({ day: 'numeric' })} ${f({ month: 'short' })} ${f({ year: 'numeric' })}`;
}

/** A tier's result from its legs: lost as soon as one leg loses, won when every non-void leg won. */
export function tierResult(legs) {
  if (!legs?.length) return null;
  const r = legs.map((l) => l.result || 'pending');
  if (r.includes('lost')) return 'lost';
  if (r.includes('pending')) return 'pending';
  return r.every((x) => x === 'void') ? 'void' : 'won';
}

/** v23: a tier with a void leg carries `settled` (its odds with that leg at 1.00) once it is won; none otherwise. */
export function withSettled(t) {
  const { settled, ...rest } = t;
  const v = t.legs?.some((l) => l.result === 'void') ? settledOdds(t.legs) : null;
  return v ? { ...rest, settled: v } : rest;
}
/** Copy of a published day with each leg's result from scores: Map(matchId -> finalScore() result). */
export function applyGrades(day, scores) {
  const tiers = day.tiers.map((t) => {
    const legs = t.legs.map((l) => {
      if (l.result && l.result !== 'pending') return l;
      const s = scores.get(String(l.matchId));
      // s.results (v18): per-market results from Polymarket's resolution when no score source has a final
      const result = !s ? 'pending' : s.void ? 'void' : s.results ? (s.results[l.key] || 'pending') : (gradeLeg(l.key, s.ft, s.ht) || 'pending');
      // v23: a void leg says why (postponed / cancelled / abandoned ...), shown as "Void · postponed"
      const why = result === 'void' && s?.reason ? { voidReason: s.reason } : {};
      return { ...l, result, ...why, ...(s?.ft ? { score: `${s.ft.h}-${s.ft.a}`, ...(s.ht ? { ht: `${s.ht.h}-${s.ht.a}` } : {}) } : {}) };
    });
    return withSettled({ ...t, legs, result: tierResult(legs) });
  });
  return { ...day, tiers };
}

/** Hit rates over graded legs and settled tiers of the given days (void legs ignored). */
export function trackRecord(days) {
  let legs = 0, legsWon = 0, combos = 0, combosWon = 0, nDays = 0;
  for (const d of days || []) {
    let any = false;
    for (const t of d.tiers || []) {
      for (const l of t.legs) if (l.result === 'won' || l.result === 'lost') { legs++; any = true; if (l.result === 'won') legsWon++; }
      const r = t.result || tierResult(t.legs);
      if (r === 'won' || r === 'lost') { combos++; if (r === 'won') combosWon++; }
    }
    if (any) nDays++;
  }
  return { days: nDays, legs, legsWon, combos, combosWon, legRate: legs ? legsWon / legs : null, comboRate: combos ? combosWon / combos : null };
}

/** v23: why a listing is off, in one word for the "Void · postponed" label: postponed | cancelled | abandoned | awarded. */
export function cancelReason(status) {
  const s = String(status || '');
  if (/postp/i.test(s)) return 'postponed';
  if (/canc/i.test(s)) return 'cancelled';
  if (/abd|aband/i.test(s)) return 'abandoned';
  if (/awarded|awd|w\.?o/i.test(s)) return 'awarded';
  return 'cancelled';
}
/** Settled odds of a tier (standard accumulator rule): the product of its won legs' odds, a void leg counting 1.00;
 *  null until the tier is won, or when every leg is void. */
export function settledOdds(legs) {
  if (tierResult(legs) !== 'won') return null;
  const live = legs.filter((l) => l.result !== 'void');
  return live.length ? Math.round(live.reduce((p, l) => p * l.odds, 1) * 100) / 100 : null;
}
export const LS_GAP_MS = 90 * 60e3;
const youth = (s) => /\b(women|womens|ladies|fem|femenino|feminine|w|u\d{2}|youth|reserves?|ii)\b/i.test(String(s));
/** v18: LiveScore event start "20261230193000" (date feed requested with offset 0 = UTC) -> ms. */
export function lsTime(esd) {
  const m = String(esd || '').match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})/);
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) : null;
}
/** v18: final and half-time score of one match from LiveScore's free date feed (events flattened from Stages), the
 *  same shape as finalScore(): null until full time; {cancelled} for a postponed / cancelled / abandoned listing (a
 *  status only, never a verdict: see legFinal), {void} for one settled after extra time or penalties (as ESPN grading
 *  does). Both teams must agree and a women's / youth / reserve side never matches a senior one. Kick-off within
 *  90 minutes by default; `gapMs` widens it (a rescheduled match: same teams, same or adjacent day, any time).
 *  v19 (2026-12-31, Tijuana v Juarez): a listing with a final score always beats one marked cancelled. */
export function lsFinal(events, home, away, kickoff, { gapMs = LS_GAP_MS } = {}) {
  const cands = [];
  for (const e of events || []) {
    const t = lsTime(e.Esd);
    if (!Number.isFinite(kickoff) || t == null || Math.abs(t - kickoff) > gapMs) continue;
    const h = e.T1?.[0]?.Nm || '', a = e.T2?.[0]?.Nm || '';
    // a women's / youth side never stands in for the senior team (and the other way round)
    if (youth(`${h} ${a} ${e.stage || ''}`) !== youth(`${home} ${away}`)) continue;
    const s = Math.min(teamSim(h, home), teamSim(a, away)), sw = Math.min(teamSim(h, away), teamSim(a, home));
    const score = Math.max(s, sw);
    if (score > 0) cands.push({ e, swap: sw > s, score, gap: Math.abs(t - kickoff) });
  }
  if (!cands.length) return null;
  const top = Math.max(...cands.map((c) => c.score));
  const read = ({ e, swap }) => {
    const st = String(e.Eps || '');
    if (/^(postp|canc|abd|aband|awarded|awd|w\.?o)/i.test(st)) return { cancelled: true, src: 'LiveScore', reason: cancelReason(st) };
    if (/^(AET|AP|Pen)/i.test(st)) return { void: true };
    if (st !== 'FT') return null;
    const n = (x) => (x === '' || x == null ? NaN : Number(x));
    let ft = { h: n(e.Tr1), a: n(e.Tr2) }, ht = { h: n(e.Trh1), a: n(e.Trh2) };
    if (!Number.isFinite(ft.h) || !Number.isFinite(ft.a)) return null;
    if (swap) { ft = { h: ft.a, a: ft.h }; ht = { h: ht.a, a: ht.h }; }
    return { ft, ht: Number.isFinite(ht.h) && Number.isFinite(ht.a) ? ht : null, src: 'LiveScore' };
  };
  const got = cands.filter((c) => c.score === top).sort((x, y) => x.gap - y.gap).map(read);
  return got.find((r) => r?.ft) || got.find((r) => r?.void) || got.find((r) => r?.cancelled) || got[0] || null;
}

/** Final and half-time score from an ESPN summary (or a scoreboard competition wrapped as one), or null if the match
 *  isn't finished. v19: a postponed / cancelled / abandoned status is {cancelled} (a status, not a verdict: ESPN
 *  marked Tijuana v Juarez of 30 Dec 2026 canceled although it was played, 2-2); legFinal cross-checks every source.
 *  A friendly in three periods (or any format other than two halves) has no half-time: ht null, full time = the total. */
export function finalScore(summary) {
  const c = summary?.header?.competitions?.[0];
  const t = c?.status?.type || {};
  if (/POSTPONED|CANCELED|CANCELLED|ABANDONED/.test(t.name || '')) return { cancelled: true, src: 'ESPN', reason: cancelReason(t.name) };
  if (!t.completed) return null;
  const side = (h) => (c.competitors || []).find((x) => x.homeAway === h) || {};
  const H = side('home'), A = side('away');
  const ft = { h: Number(H.score), a: Number(A.score) };
  // a game settled after extra time or penalties: bets settle on 90 minutes, which ESPN doesn't split out here
  if (/AET|PEN|EXTRA|SHOOTOUT/i.test(`${t.name} ${t.detail}`)) return { void: true };
  if (!Number.isFinite(ft.h) || !Number.isFinite(ft.a)) return null;
  const periods = Math.max(H.linescores?.length || 0, A.linescores?.length || 0);
  const lh = Number(H.linescores?.[0]?.displayValue), la = Number(A.linescores?.[0]?.displayValue);
  const halves = periods <= 2;
  return { ft, ht: halves && Number.isFinite(lh) && Number.isFinite(la) ? { h: lh, a: la } : null };
}

