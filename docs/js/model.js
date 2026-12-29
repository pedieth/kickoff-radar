// Match model: strength -> expected goals -> Dixon-Coles bivariate Poisson -> score grid -> market probabilities.
// Ported from The Open Model, lib/model.ts (https://github.com/Hicruben/theopenmodel, MIT License,
// Copyright (c) 2026 The Open Model, theopenmodel.com). Same constants and formulas; the grid and the
// market helpers here take expected goals directly, so a rating that is not ClubElo can feed them too.
// References: Maher (1982); Dixon & Coles (1997).
//
// Original license:
// MIT License
//
// Copyright (c) 2026 The Open Model (theopenmodel.com)
//
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files (the "Software"), to deal
// in the Software without restriction, including without limitation the rights
// to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
// copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions:
//
// The above copyright notice and this permission notice shall be included in all
// copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
// FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
// AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
// LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
// OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
// SOFTWARE.

export const DC_RHO = -0.13;      // Dixon-Coles low-score correction (empirical fit)
export const HOME_ADV_CLUB = 65;  // ClubElo-style home advantage in Elo points
const MAX_GOALS = 8;

function dcTau(a, b, lambda, mu, rho) {
  if (a === 0 && b === 0) return 1 - lambda * mu * rho;
  if (a === 0 && b === 1) return 1 + lambda * rho;
  if (a === 1 && b === 0) return 1 + mu * rho;
  if (a === 1 && b === 1) return 1 - rho;
  return 1;
}

export function expectedScore(ratingA, ratingB, homeBonusA = 0) {
  return 1 / (1 + 10 ** ((ratingB - (ratingA + homeBonusA)) / 400));
}

/** Elo difference -> expected goals (Poisson lambda), clamped to 0.3..3.5 as in the original. */
export function expectedGoals(rating, opponent, homeBonus = 0) {
  const diff = (rating + homeBonus) - opponent;
  return Math.max(0.3, Math.min(3.5, 1.35 + diff / 400));
}

/** Home and away expected goals for two ratings, home advantage split as in the original (away gets -adv/2). */
export function xgFromRatings(rHome, rAway, homeAdv = HOME_ADV_CLUB) {
  return { lambda: expectedGoals(rHome, rAway, homeAdv), mu: expectedGoals(rAway, rHome, -homeAdv / 2) };
}

export function poissonPmf(k, lambda) {
  if (lambda <= 0) return k === 0 ? 1 : 0;
  let p = Math.exp(-lambda);
  for (let i = 1; i <= k; i++) p *= lambda / i;
  return p;
}

/** Full normalised score grid [home 0..8][away 0..8] for expected goals lambda (home) and mu (away). */
export function scoreGridXg(lambda, mu, rho = DC_RHO) {
  const raw = [];
  let total = 0;
  for (let a = 0; a <= MAX_GOALS; a++) {
    raw[a] = [];
    for (let b = 0; b <= MAX_GOALS; b++) {
      const p = Math.max(0, poissonPmf(a, lambda) * poissonPmf(b, mu) * dcTau(a, b, lambda, mu, rho));
      raw[a][b] = p;
      total += p;
    }
  }
  for (let a = 0; a <= MAX_GOALS; a++) for (let b = 0; b <= MAX_GOALS; b++) raw[a][b] /= total;
  return raw;
}

/**
 * Every market probability the combo can price, from expected goals.
 * 1X2, double chance, draw no bet, BTTS, over/under 0.5-4.5 (full time) and 0.5-2.5 (first half).
 * First half: an independent Dixon-Coles grid at 45% of the full-time expected goals
 * (an approximation added here, not part of the original model).
 */
export function marketsFromXg(lambda, mu) {
  const g = scoreGridXg(lambda, mu);
  let home = 0, draw = 0, away = 0, btts = 0;
  const totals = [0, 0, 0, 0, 0]; // P(total goals == k) for k < 5 (over N.5 = 1 - sum(k <= N))
  for (let a = 0; a <= MAX_GOALS; a++) for (let b = 0; b <= MAX_GOALS; b++) {
    const v = g[a][b];
    if (a > b) home += v; else if (a < b) away += v; else draw += v;
    if (a >= 1 && b >= 1) btts += v;
    if (a + b < 5) totals[a + b] += v;
  }
  const over = {};
  let cum = 0;
  for (let k = 0; k < 5; k++) { cum += totals[k]; over[`${k}.5`] = 1 - cum; }
  const h = scoreGridXg(lambda * 0.45, mu * 0.45);
  const ht = [0, 0, 0];
  for (let a = 0; a <= MAX_GOALS; a++) for (let b = 0; b <= MAX_GOALS; b++) if (a + b < 3) ht[a + b] += h[a][b];
  const over1h = { '0.5': 1 - ht[0], '1.5': 1 - ht[0] - ht[1], '2.5': 1 - ht[0] - ht[1] - ht[2] };
  // second half: the other 55% of the expected goals, same independent-grid approximation as the first half
  const h2 = scoreGridXg(lambda * 0.55, mu * 0.55);
  const t2 = [0, 0, 0];
  for (let a = 0; a <= MAX_GOALS; a++) for (let b = 0; b <= MAX_GOALS; b++) if (a + b < 3) t2[a + b] += h2[a][b];
  const over2h = { '0.5': 1 - t2[0], '1.5': 1 - t2[0] - t2[1], '2.5': 1 - t2[0] - t2[1] - t2[2] };
  // handicap plus side: P(home +N.5 wins) = P(away wins by N or fewer), and the other way round
  const ahHome = {}, ahAway = {};
  for (const n of [1, 2]) {
    let hh = 0, aa = 0;
    for (let a = 0; a <= MAX_GOALS; a++) for (let b = 0; b <= MAX_GOALS; b++) { if (b - a <= n) hh += g[a][b]; if (a - b <= n) aa += g[a][b]; }
    ahHome[`${n}.5`] = hh; ahAway[`${n}.5`] = aa;
  }
  return {
    home, draw, away,
    dc1x: home + draw, dcx2: draw + away, dc12: home + away,
    dnbHome: home / (home + away), dnbAway: away / (home + away),
    btts, over, over1h, over2h, ahHome, ahAway, xgHome: lambda, xgAway: mu,
  };
}

/** 1X2 from two Elo ratings, exactly as the original matchProb. */
export function matchProb(eloHome, eloAway, homeAdv = HOME_ADV_CLUB) {
  const { lambda, mu } = xgFromRatings(eloHome, eloAway, homeAdv);
  const m = marketsFromXg(lambda, mu);
  return { home: m.home, draw: m.draw, away: m.away, xgHome: lambda, xgAway: mu };
}
