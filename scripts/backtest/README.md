# Selection principle (Pedi, 2026-12-29 13:44 Tehran; every tier from the 2026-12-30 combo)

Nothing is forced in any tier and there are no fixed market patterns. Any allowed market may be picked (under 1.5,
over 3.5, 1st half over 1.5, home or away win, double chance, BTTS, draw ...) when it is the best-supported,
value-worthy pick for that tier's odds band: the price is at or above our fair chance (EV not negative), our chance is
not under the de-vigged market, the stats model agrees (model >= market fair chance), and there are real reasons
behind it (recent form pointing the same way, table, lineups / injuries, model). Never picked by price alone, low or
high. If no pair qualifies, the tier has no picks that day rather than relaxing. Changes ship only when they move
accuracy toward winning; every number below says honestly whether they did.

# Combo backtest (2026-12-27)

Data: football-data.co.uk season CSVs, 19 leagues (E0 E1 E2 E3 SC0 SC1 D1 D2 I1 I2 SP1 SP2 F1 F2 N1 B1 P1 T1 G1),
seasons 2022-23 to 2026-27 (to 21 Dec 2026): 30,269 matches with Bet365 prices. Not committed; fetch with

    mkdir -p data && for s in 2223 2324 2425 2526 2627; do for l in E0 E1 E2 E3 SC0 SC1 D1 D2 I1 I2 SP1 SP2 F1 F2 N1 B1 P1 T1 G1; do
      curl -sfL "https://www.football-data.co.uk/mmz4281/$s/$l.csv" -o data/$s-$l.csv; done; done
    node build.mjs && python3 sim.py && python3 sim2.py && python3 sig.py && python3 cal.py

How it mirrors production: sharp base = pre-match Betfair Exchange (else market average) 1X2 and O/U 2.5,
fitted with the repo's own `fitXg` / `marketsFromXg`; offered price = Bet365 pre-match (1X2, O/U 2.5; double
chance derived from Bet365 1X2); combo days 09:30 UTC to 02:30 UTC next day; tier bands, leg counts, MIN_EV,
league diversity and match reuse as in `selectCombo`. The stats model is approximated by an Elo built from the
results themselves (ClubElo was unreachable), so model-blend findings carry that caveat.
Train = 2023-24 + 2024-25 (2022-23 is Elo burn-in); held out = 2025-26 + 2026-27.

Held-out results (leg hit / full-combo hit):

| Tier | 0.7 market + 0.3 model (old) | market only (new) |
|---|---|---|
| Easy | 81.3% / 60.1% (148 combos) | 83.2% / 61.5% (187) |
| Medium | 67.2% / 27.8% (176) | 66.7% / 31.6% (193) |
| Hard | 54.6% / 15.8% (228) | 56.2% / 19.2% (250) |
| Extreme | 46.4% / 21.7% (318) | 47.2% / 23.4% (269) |
| All | 61.6% / 27.9% | 63.7% / 31.9% |

Bootstrap over days (held out): leg +2.0 pts (90% CI +0.4..+3.6), combo +3.9 pts (+1.2..+6.7). Train seasons agree
(61.6% -> 63.4% legs). Log loss also prefers market weight 1.0 on train (0.95 on test, flat).

Tried and not shipped: per-market calibration table (legs +0.8 pts but Easy/Extreme combos fell), direct de-vig
instead of the grid fit (mixed), MIN_EV other than -0.05 (worse or empties tiers), league filters (no league is
consistently off: every league within +-2 pts of market, signs flip between train and test).
Pinnacle (PS) is not in fixtures.csv any more, so it can't be used live; on history PS, market average and
Betfair are within 0.006 log loss of each other (1X2: PS 0.9966, Avg 0.9971, BFE 1.0024).

## Weekly learning loop (2026-12-27)

`scripts/learn/learn.mjs` (workflow `learn.yml`, Monday 04:00 UTC) refetches these files plus our own graded combos,
holds out the last 120 days, fits one number per market key x odds band (shrunk: sum(won - p) / (n + 500), cap
+-3 pts, cells under 30 results stay 0) and scores it against the current `docs/data/learned.json` with the
production `selectCombo`. It is adopted only if held-out log loss is lower and no tier's leg or combo hit rate is
lower; otherwise the file keeps its adjustment and only its check stamp changes. `docs/data/learn-log.json` keeps the
last 26 runs and realized-vs-predicted tables per market, tier, league and (own legs) per signal.
First run (held out 25 Aug to 23 Dec 2026): candidate log loss 0.63090 vs 0.63111, but Easy combos 59.1% vs 65.1%,
so not adopted; the shipped file is neutral.

## Mixed sports v11 (2026-12-29)

Pedi (2026-12-29 10:15 Tehran): tennis and NBA legs may join whenever one is genuinely good. Rule (combo-lib v11,
`otherLegOk`, `clearlyBetter`, `OTHER_TIERS`, from combos dated 2026-12-30): NBA moneyline or tennis match winner,
priced by Polymarket (mid) or DraftKings de-vigged, odds inside the tier's per-leg band, market chance >= 1 / band top,
no key-player doubt (NBA: ESPN season leaders vs the ESPN injury list, unknown = doubt; tennis: no retirement or
walkover in 14 days), EV >= -0.5% (price rounding). The pair with it replaces the football pair only at a stricter
quality step, or at the same step with a joint chance beyond the 1% tie margin (or, inside the tie, EV 1 pt higher).
Extreme tries it only when its draw + over 2.5 pair is missing. 2 legs, 2 matches, same ranges.

`sports/mixed-v11.mjs` (production selectCombo; football-data days as two-legs.mjs; bt/sports/other.json from
build_other.py). NBA and tennis legs are modelled at the Polymarket fair price (odds = 1 / de-vigged sharp chance),
since production prices tennis by Polymarket only. No injury history, so doubt = false in the test. Void = push.
Matched days (tier filled by football alone and by the mixed run), football only -> mixed:

| Held out 2025-07 to 2026-12 | Easy | Medium | Hard | Extreme |
|---|---|---|---|---|
| tennis, all tiers | 47.6 -> 47.9 (336) | 34.2 -> 37.2 | 21.4 -> 22.0 | 14.0 -> 14.3 |
| NBA, all tiers | 47.6 -> 49.1 | 34.2 -> 31.0 | 21.4 -> 20.2 | 14.0 -> 14.6 |
| **shipped: tennis Easy/Medium/Hard** | 47.6 -> 47.9 (+15 days at 60.0%) | 34.2 -> 37.2 (+17 at 41.2%) | 21.4 -> 22.0 (+16 at 25.0%) | 14.0 -> 14.6 |

Train 2023-24 + 2024-25, same: tennis all tiers Easy 50.3 -> 53.1, Medium 32.7 -> 35.2, Hard 18.0 -> 23.8, Extreme
13.6 -> 13.2 (so Extreme stays football); NBA Easy 50.3 -> 47.8, Medium 32.7 -> 33.8, Hard 18.0 -> 17.8, Extreme
13.6 -> 12.7. Shipped config on train: Easy 53.1, Medium 35.2, Hard 23.8, Extreme 13.6 -> 13.4 (one combo; Extreme
takes no tennis, the change comes from other tiers using fewer football matches). NBA is off in every tier (code kept,
gated). Mixed share of held-out combos: Easy 139 of 351, Medium 151 of 353, Hard 123 of 352 (tennis season only).
Caveats: tennis-data sharp prices are Pinnacle closing, a bit sharper than a Polymarket mid at 09:30 UTC; with the
Bet365 price instead of the fair price (variant `book`) tennis came in rarely and held-out Easy/Medium dipped 0.3 pts,
which does not match production pricing. In production an NBA leg is offered at the lowest quote (DraftKings, with
margin), so its EV is usually below zero and it would rarely pass even if switched on.

## Other sports (2026-12-27)

Data (free): tennis-data.co.uk ATP and WTA 2023 to mid 2026 (19,053 matches; Bet365 offered, Pinnacle de-vigged else
market average as the sharp price; fetched through web.archive.org because the site answers 403 to scripts) and ESPN
NBA 2024-25, 2025-26 and 2026-27 to 26 Dec (3,104 games; DraftKings closing moneyline, spread and total from the
core odds API, de-vigged). Asian and Australian tennis venues are dropped (outside the 09:30 to 02:30 UTC window;
tennis-data has no start times). Same days, tiers, MIN_EV and selection as above; train 2023-24 + 2024-25, held out
2025-26 + 2026-27. Scripts in `sports/` (`x2j.py`, `nbafetch.mjs`, `build_other.py`, then `mix2.py`, `fac.py`, `fin2.py`).

Calibration (held out, real vs de-vigged market): tennis favourites Easy 79.9% vs 78.0%, Medium 64.8% vs 63.8%,
Hard 52.7% vs 53.6%, Extreme 44.3% vs 43.5%; NBA moneyline Easy 80.3% vs 80.0%, Hard 48.7% vs 53.6%, Extreme 45.2%
vs 43.9%.

Held-out combo hit on matched days (days football already filled the tier), football only -> mixed:

| Variant | Easy | Medium | Hard | Extreme |
|---|---|---|---|---|
| tennis, all tiers | 61.5 -> 62.0 | 31.6 -> 29.5 | 19.2 -> 19.2 | 23.4 -> 24.5 |
| NBA, all markets | 61.5 -> 61.5 | 31.6 -> 31.1 | 19.2 -> 18.4 | 23.4 -> 24.5 |
| **shipped: tennis E/H/X + NBA moneyline X** | 61.5 -> 62.0 (187) | 31.6 -> 32.1 (193) | 19.2 -> 19.6 (250) | 23.4 -> 26.4 (269) |

Train, same config: Easy 59.7 -> 61.6, Medium 28.6 -> 28.6, Hard 17.5 -> 17.3, Extreme 21.8 -> 22.4. Extra combos on
days football could not fill (held out): Easy 55 at 56.4%, Hard 32 at 28.1%, Extreme 135 at 26.7%.

Factors (linear nudge fitted on train, cap 2 pts, held-out log loss change, negative = better): tennis matches in the
last 7 days -1.7e-4 (also in train), last 14 days -0.6e-4, rest days +0.1e-4, form vs market +1.9e-4, surface record
+0.4e-4, H2H 0.0, recent retirement +0.1e-4 (real 54.8% vs market 54.6%); NBA back-to-back -4.7e-4 train but +3.2e-4
held out. The 7-day load nudge lowered held-out Hard and Extreme combos (19.2 -> 18.8, 24.5 -> 23.8), so no factor is
added; they are shown as info and recorded for the learn loop. Not testable for free: tennis home country (no
nationality in the data), weather, NBA injuries history, Polymarket alternate lines.

## Injuries, lineups and other open data (evaluated 2026-12-27)

| Source | License / terms | Verdict |
|---|---|---|
| BigBallsData `/v1/injuries` (free key, top 5 leagues + MLS) | own terms: derived outputs may be published, raw fields may not be republished | **Shipped log-only.** Free football feed is retrospective (who missed the team's latest held match; no status, reason or fixture) and point-in-time history (`/v1/as-of/injuries`) is paid (Edge), so no leak-free backtest is possible. Counts go to `sig.f` (`absH`, `absA`, `absAge`) for the learn loop; probabilities untouched. Names not shown (terms, and "missed last match" is not "out"). |
| FPL bootstrap-static (EPL) | public API | Kept as is (already in production, capped nudge). |
| martineastwood/penaltyblog (Dixon-Coles, pi/Elo ratings) | MIT | Not added: the repo already fits a Dixon-Coles grid, and a ratings blend lost to market-only on held-out data (table above). |
| probberechts/soccerdata (FBref, Understat, Sofascore, ESPN scrapers) | Apache-2.0 code; scraped sites' terms forbid or limit automated use | Not used: Sofascore/FBref/Transfermarkt terms, Python plus scraping in the Action is fragile, and xG is already priced by the market. |
| amosbastian/understat | MIT code, Understat data has no license | Not used (same reason, no data license). |
| JaseZiv/worldfootballR | no license file on GitHub; R, FBref/Transfermarkt scraping | Not used. |
| Transfermarkt injury scrapers (salimt/football-datasets etc.) | no license; Transfermarkt terms forbid scraping | Not used. |
| Sofascore lineup scrapers / APIs | MIT wrappers around an unofficial API whose terms forbid it | Not used. |
| JeffSackmann tennis_atp / tennis_wta (for tennis Elo) | CC BY-NC-SA (non-commercial, not on our allowed list); tennis_atp answers 404 on GitHub now | Not used. Tennis form/load factors already tested above: no gain. |
| mxufc29/nbainjuries (official NBA injury report PDFs, historical) | MIT | Not added yet: the only history route for NBA injuries, but NBA is Extreme-only, the DraftKings closing line already prices the report, and parsing thousands of PDFs (Java/tabula) does not fit this pass. ESPN NBA injuries stay info-only. |

## Selection rules (2026-12-28, `select.mjs`)

Same football-data history and production `selectCombo`, train 2023-24 + 2024-25, held out 2025-26 + 2026-27
(leg hit / combo hit, combos in brackets):

| Variant | Easy | Medium | Hard | Extreme |
|---|---|---|---|---|
| current, held out | 83.4 / 61.0 (187) | 66.8 / 31.1 (193) | 55.6 / 18.4 (250) | 45.9 / 21.9 (269) |
| **shared-match repair, tol 0** (shipped) | same | same | same | same |
| repair, tol 0.005 | same | same | 55.5 / 18.4 | same |
| kickoff-time spread on ties | 83.4 / 61.0 | 67.0 / 31.6 | 55.7 / 18.4 | same |
| current, train | 83.5 / 61.1 (321) | 65.2 / 29.2 (318) | 54.8 / 16.4 (342) | 45.9 / 20.8 (380) |
| kickoff-time spread, train | 83.2 / 60.4 | 65.2 / 28.6 | 54.8 / 15.8 | 46.0 / 21.6 |

Shipped: after the greedy pass, a match two tiers share is swapped out of one of them when an unused match at least
as likely fits that tier (`REPAIR_TOL = 0`); it never lowered a tier on train or held out. Not shipped: the kickoff
spread (train Easy, Medium and Hard combos fell) and any looser repair tolerance (Hard legs fell).

## Run log 2026-12-28

- Actions: no scheduled run of combo.yml (03:00 UTC) or learn.yml (Mon 04:00 UTC) fired on 2026-12-28 (0 runs ever). Added
  off-the-hour backup crons (combo 10:41 and 12:17 UTC, publish stays once a day; learn 07:23 UTC Mon, skipped if that
  day's run is already logged). The repo token cannot call workflow_dispatch (403).
- Dropping odds (idea from menteymotivacionestoica-debug/dropping-odds-study, CC BY 4.0 summary data, Pinnacle drops
  beat the fair close). Tested on football-data.co.uk market-average open (AvgH/AvgA) vs close (AvgCH/AvgCA), home and
  away sides with close chance 0.42 to 0.90 (our bands). Real vs close chance, by open-to-close move:

  | Move (pts) | train 23-24, 24-25 | held out 25-26, 26-27 |
  |---|---|---|
  | under -6 | 58.0 vs 52.6 (193) | 46.5 vs 52.1 (127) |
  | -6 to -2 | 53.4 vs 53.3 (1509) | 54.1 vs 52.8 (981) |
  | -2 to +2 | 56.6 vs 55.0 (5098) | 55.9 vs 54.5 (3677) |
  | +2 to +6 | 58.3 vs 56.4 (2462) | 57.7 vs 55.6 (1771) |
  | over +6 | 62.8 vs 56.9 (382) | 59.7 vs 55.8 (288) |

  Steam toward a side keeps paying a little past the close (about +4 pts at +6 or more, about 1.3 SE held out), which
  backs the sign of the existing DraftKings `lineNudge` (0.3 x move, cap 2 pts). Not shipped as a bigger nudge: the
  test uses the closing price, which we never have at 13:00 Tehran, so it is not leak-free. Revisit once our own
  graded legs (sig.line) give 300+ results in the learn loop.
- Also looked at: tipsaudit/track-record-public (CC BY 4.0 tipster predictions with Pinnacle close; a record, not an
  input, skip), AnishKhetani/premier-league-data (repackaged football-data.co.uk, EPL only; we already read the source),
  ClubElo helpers (ratings blend already lost to market only).

## Two-leg tiers (2026-12-28, `two-legs.mjs`)

Pedi's rule from 2026-12-29: every tier exactly 2 legs from 2 matches, Easy total about 2.0 and each tier clearly above the
one before. Same football-data history (19 leagues, Bet365 offered, Betfair/average sharp), 899 combo days, train
2023-24 + 2024-25, held out 2025-26 + 2026-27. Combo hit @ average total odds, flat-stake return (ROI) at the offered price:

| | Easy | Medium | Hard | Extreme |
|---|---|---|---|---|
| before, train (3 legs, X 2) | 61.1% @1.56, −5.8% (321, 124 days short) | 29.2% @3.06, −11.5% (318) | 16.4% @5.48, −11.7% (342) | 20.8% @4.27, −10.7% (380) |
| before, held out | 61.0% @1.57, −4.7% (187, 92 short) | 31.1% @3.08, −4.4% (193) | 18.4% @5.51, +2.5% (250) | 21.9% @4.31, −6.9% (269) |
| **v7, train** | 50.3% @1.97, −1.0% (471) | 32.7% @2.89, −5.6% (471) | 18.0% @4.38, −21.9% (471) | 11.7% @8.49, −3.3% (471) |
| **v7, held out** | 47.6% @1.99, −6.2% (336) | 34.2% @2.88, −2.0% (336) | 21.4% @4.38, −6.8% (336) | 11.9% @8.38, −4.5% (336) |

v7 fills every tier on every day with 2+ matches (the 92 remaining short days have one match in the window); before,
up to 124 days per tier were short. Joint chance predicted vs real on Hard: 22.8% vs 19.5% (long double chance at 2.0+
and away wins are over-rated by the grid; learn-log shows the same cells negative).

Variants tried (all days, combo hit / ROI): reliable-league preference on vs off: Easy 49.1% / −3.6% vs 46.1% / −9.3%,
Medium 33.6% / −3.6% vs 32.8% / −5.8%, Hard 21.2% / −8.6% vs 22.3% / −5.0%, Extreme 11.5% / −4.8% vs 12.6% / +6.9%
(Hard/Extreme within noise; kept on for every tier as Pedi asked, it also keeps out leagues this data can't test such as
the English National League). Best value first instead of safest pair: lower on train in every tier. EV cap (legs with a
big "edge" hit 9 to 13 pts under their probability: the edge is usually stale or mismatched data) at 1 to 8%: no
consistent gain. No long double chance (≥1.70 / ≥1.85): Hard +0.7 pts, Extreme −1.4 to −1.8, not shipped. Wider or
narrower per-leg bands and Hard 4-5 / Extreme 7-8.5: within noise, not shipped. The strict step's line and model checks
can't be tested here (no DraftKings history, no model in this data).

## Extreme specialty (2026-12-28, Pedi)

Question: can Extreme (2 legs, total 7-10) hit more often as a football "specialty" pair? Same data and split as above;
study scripts outside the repo, the shipped rule re-checked with production `selectCombo` in `two-legs.mjs`.
History has Bet365 prices for 1X2 and O/U 2.5 only, so over 3.5 / 4.5 and BTTS-and-over 2.5 were priced synthetically
(Poisson from the fitted xG x that match's Bet365 O/U 2.5 margin, +3% for the bet-builder) - their hit rates are real,
their returns are an estimate. Extreme only (other tiers pick first and are unchanged).

| Design (7-10 unless noted) | train hit @ avg odds, return | held-out hit @ avg odds, return |
|---|---|---|
| v7 generic (before) | 11.7% @8.49, -3.3% | 11.9% @8.38, -4.5% |
| (a) two draws, safest pair | 9.1% @9.56, -13.8% | 9.0% @9.58, -11.8% |
| (a) two draws by signals (league / team draw rate, odds gap, under-lean) | 7.9% @9.62, -25.2% | 7.1% @9.62, -29.6% |
| (a) two draws 7-12 | 8.2% @10.74, -11.6% | 9.3% @10.75, +0.1% |
| (b) draw + over 3.5* | 11.0% @8.11, -13.2% | 11.1% @8.12, -11.2% |
| **draw + over 2.5 (shipped)** | **13.6% @7.53, +2.3%** | **14.0% @7.57, +4.2%** |
| (d) over 3.5* + over 3.5* | 11.2% @7.80, -14.2% | 14.8% @7.89, +16.5% (train says noise) |
| (d) over 3.5* + BTTS & over 2.5* | 12.4% @7.41, -9.2% | 12.5% @7.29, -8.0% |
| (d) over 4.5* + over 2.5 | 13.0% @7.96, +1.6% | 11.2% @7.96, -11.1% |

Calibration of the shipped pair (predicted joint chance vs real): train 13.4% vs 13.6%, held out 13.3% vs 14.0%
(v7: 12.1% vs 11.7%, 12.4% vs 11.9%). Every season beat v7 on hit rate in the study sim (23-24 13.0 vs 10.8, 24-25 15.8 vs 12.6,
25-26 16.0 vs 13.4, 26-27 10.3 vs 8.7). The return gain is not significant on its own (paired bootstrap over days,
held out +15.7 pts, 90% CI -15.6..+48.2), so it ships on the consistent hit-rate gain at similar odds with return no
worse. Draw-rate signals (league and team draw rate, odds gap, under lean) add nothing over the market price: their
residuals flip sign between train and held out. Per-leg odds bands on the pair (draw 2.8-4.5 / over 1.6-3.0 etc.)
were noisier and not better, so the pattern uses none; the total range stays 7-10 (7-12 was no better).
Fallback: when no draw + over 2.5 pair fits 7-10 the generic v7 pick is used (33 of 807 filled days in the backtest).

## Wide pool and Hard fair price (2026-12-28, Pedi: "higher hit rate", `wide/`)

What the live pool really carries (dry run for 2026-12-29, 47 matches): Bet365 via ESPN 1X2 + double chance (17 of 40
summaries) and one O/U line; DraftKings 1X2 + O/U (37); Polymarket on 44 of 47 matches: match totals 0.5 to 8.5,
1st-half totals 0.5 to 3.5 and BTTS (32), moneyline. No live source offers draw no bet or team totals, so those are not
in the pool. The two-legs backtest only had Bet365 1X2 / DC / O/U 2.5, so it never saw the Polymarket legs the picker
actually uses.

Data: (1) football-data.co.uk 2023-24 to 2026-27 as above, with every key the live pool can carry graded from the
real result (half-time HTHG/HTAG for 1st-half legs); (2) **real Polymarket prices**: 33,632 closed soccer events
Aug-Dec 2026 (gamma `/events/keyset`, tag 100350), matched to 2,745 of 3,020 football-data matches, and each market's
price at the 09:30 UTC publish from `data-api.polymarket.com/v2/prices-history` (hourly buckets; the trailing
`resolution_seconds: 0` point is the settled price and is skipped): 1,745 matches with a pre-publish price
(24,705 tokens, 15,687 priced). Before Aug 2026 Polymarket legs are modelled for 60% of matches (the coverage seen in
Aug-Dec) at a calibrated price: grid probability + the real-minus-grid shift per market x probability decile
(all seasons) - so those seasons test the selection, and only Aug-Dec 2026 tests real prices.
Run (repo root): `node scripts/backtest/wide/pm-events.mjs <from> <to> out/ev-MM.json` per month, `pm-match.mjs`,
`pm-prices.mjs` (repeat until todo 0), `build.mjs`, `python3 feat.py`, then `final.mjs`, `boot.mjs`, `python3 ctx.py`
(`WIDE_OUT` = work dir, `FD_DIR` = the CSVs).

Calibration of the goal grid (real minus predicted, train 2023-25 / held 2025-27, consistent in both): 1st half over
0.5 at 60-80% +3.4/+2.0 pts, 1st half over 1.5 at 30-40% -2.1/-2.8, match over 1.5 at 70-80% -1.5/-1.9, over 0.5
+1.2/+1.2. Polymarket prices these better (Aug-Dec 2026: 1st half under 1.5 real 63.3%, Polymarket 62.8%, grid
60.5%). Because the pair rule takes the safest pair at the price, it chased exactly the legs the grid over-rates
(Hard picked 1st half over 1.5 at "48.6%" that hit 36%).

Combo hit @ average total, return (days), wide pool:

| Variant | Easy | Medium | Hard | Extreme |
|---|---|---|---|---|
| before (v8), train 23-25 | 48.8% @1.95, −5% | 37.4% @2.71, +1% | 20.8% @4.26, −12% | 12.3% @7.54, −8% (471) |
| before, held 25-27 | 53.3% @1.95, +4% | 37.5% @2.72, +3% | 19.6% @4.32, −15% | 13.7% @7.54, +2% (336) |
| before, real prices Aug-Dec 26 | 53.9% @1.96, +5% | 37.3% @2.77, +4% | 16.7% @4.36, −29% | 8.8% @7.62, −34% (102) |
| **v9 (Hard reads Polymarket legs at their price), train** | same | same | **24.8% @4.23, +4%** | 12.7% @7.54, −5% |
| **v9, held** | same | same | **24.4% @4.27, +3%** | 14.3% @7.55, +6% |
| **v9, real prices Aug-Dec 26** | same | same | **22.5% @4.30, −6%** | 8.8% @7.61, −34% |

Hard by season 20.3 -> 25.0, 21.3 -> 24.7, 21.1 -> 25.4, 16.3 -> 22.1; paired bootstrap over days (90% CI): train
+4.0 (+1.3..+7.0), held +4.3 (+0.4..+9.4), real prices +5.9 (0.0..+11.8). Extreme moves slightly only because Hard
frees other matches. On the old Bet365-only pool nothing changes (no Polymarket legs there).

Tried and not shipped (no consistent gain, often worse on the real-price months): the same rule for Easy (train +2.8,
held 0.0, real −3.9) and Medium (train −1.9, held +6.4, real +2.0); weight 0.5 or 0.75 instead of 1 (Hard +0.6 / +0.6
train); a static per-market calibration table on our probability (all keys: Easy held −3.7, Extreme −2.7; derived
markets only: Hard held −3.3); blending the Polymarket price 50/50 for every tier. The theoretical ceiling of a fairly
priced pair at the bottom of each range is about 1/lo: Easy 52.6%, Medium 38.5%, Hard 25%, Extreme 14.3%; Easy and
Medium already sit at or above it on this pool, so more markets can't lift them much without changing the ranges.

Match context as leg filters (`feat.py`, `ctx.py`; leak-free, built only from earlier results of the same season;
real minus market chance for legs at 26-77%, train vs held): rest days (league games only, cups are not in the data),
season stage, table position and "nothing to play for" late in the season, home/away form (last 5), big or small
odds gaps, top-3 vs bottom-3. None is consistent: e.g. no-stake matches +3.5 pts more goals on train (z 5.4) and 0.0
held; away side fresher by 3+ days: draws −8.2 train, −1.6 held; top-3 vs bottom-3 goals +1.0 train, −4.0 held. The
market already prices them, so no context filter ships. Derbies can't be tested (no venue/city in the data).

## Candidate queue (Pedi 2026-12-29) - daily task tests one per run, ships only on held-out gain
1. Suspensions (red cards / accumulation) alongside injuries.
2. Weather (wind/rain/snow) beyond current signal: effect on totals legs.
3. Form and fatigue: rest days, congested fixtures, travel.
4. Head-to-head record: H2H weighted by recency and squad continuity (only current or last season meetings count; discount or drop meetings before a manager change or a big squad turnover). Always secondary to current-season form and table position (a side bottom last season may be top now): an H2H signal may only confirm or nudge what current form says, never override it (Pedi 2026-12-29). Live code already keeps H2H to meetings since 1 July of last season (`h2hSince`); no free manager-change source outside England yet.
5. Manager change (new-coach bounce window; whole staff changes too). PRIORITY: test this first.
6. Predicted and confirmed lineups (rotation/rested starters vs expected XI; confirmed XI ~1h before kickoff).

### 2026-12-29 run: candidate 5, manager change (REJECTED, not shipped)
Data: seanelvidge/England-football-results Club_Managers.csv (CC-BY-4.0, England only, E0-E3, 2324-2627; script `mgr.py`,
fuzzy club-name match, ~25 clubs unmapped, so a subset). Team result minus de-vigged Avg odds chance, per team-match,
days since the latest appointment (incl. interim):
| window | n | win | draw | over 2.5 |
| 0-30 d, train / held | 498 / 312 | -3.1 / -3.3 | +0.6 / -2.5 | -1.1 / -2.8 |
| 0-60 d, train / held | 913 / 536 | -1.6 / -1.3 | -1.6 / -2.0 | -3.5 / -1.6 |
No bounce: new-manager sides win slightly LESS than the market says (about 1.9 sigma, same sign in both halves), but it
touches only ~1.5% of legs and covers England only, so no usable filter. Other leagues have no free dated source yet
(Wikipedia season pages CC BY-SA could be scraped: next step if revisited). Next in queue: 1 (suspensions).
Status 2026-12-29: Day 1 restarted today (first publish 13:00 Tehran); no graded days yet, site endpoints all 200.

## Market whitelist (combo-lib v10, Pedi 2026-12-29)
Legs may use only: 1X2 (home, draw, away), double chance 1X / X2 / 12, total goals over 1.5 / 2.5 / 3.5 and under
1.5 / 2.5, 1st half over 0.5 / 1.5, BTTS yes / no, handicap plus side +1.5 / +2.5 (home or away, Polymarket spreads:
the "No" side of the other team's -1.5 / -2.5 market) and 2nd half over 1.5 (Polymarket second_half_totals) only when
both sides' last games put at least 60% of goals after half-time, or their meetings since last season do while both
sides' current games put at least 50% there (H2H never overrides current form). `ALLOWED_MARKETS` in combo-lib.js;
NBA and tennis legs are no longer used. Spreads and 2nd half have no price history in these files, so the backtest
below covers the other markets only.

## Working principle (Pedi 2026-12-29)
- Each lost leg gets a one-line post-mortem (which signal failed). Group misses by shared cause, fix the cause, try a different angle next.
- Keep it lean: keep only factors that measurably raise hit rate; remove noise. Focus on the main drivers.
- Low odds are not a guarantee (Pedi 2026-12-29): a leg needs independent support (form, lineups, injuries, stats model) besides a short price; never pick a leg just because its odds are low.

## Extreme v12 (2026-12-29, Pedi; from the 2026-12-30 combo)
Rule (combo-lib v12, `strictLegOk`, `legSupport`, `STRICT_STEPS`): exactly 2 legs from 2 matches, total 7.00-10.00,
both legs priced 2.40-3.40, any allowed market (no forced draw + over 2.5), each leg EV >= 0 at the offered price,
our chance not under the de-vigged market, model not clearly against, line not against, and form/table data or a
model behind it. Only quality steps 0 and 2; no qualifying pair = no Extreme picks that day.
The history has no form data, so the backtests treat every leg as supported (`support: () => true`); they test the
band, EV and no-relaxing parts only. Combo hit @ avg odds, return (tickets):

| Extreme | before (v11: draw + over 2.5) | after (v12) |
|---|---|---|
| Bet365 pool (`two-legs.mjs`), train 23-25 | 13.6% @7.53, +2.3% (471) | 11.9% @9.08, +7.0% (135) |
| Bet365 pool, held out 25-27 | **14.0% @7.57, +4.2% (336)** | **12.8% @8.75, +10.7% (78)** |
| wide pool (`wide/sim.mjs`), train | 12.5% @7.53, -6% (471) | 13.0% @7.69, -1% (408) |
| wide pool, held out 25-27 | **13.4% @7.56, 0% (336)** | **11.7% @7.75, -10% (273)** |
| wide pool, real Polymarket prices Aug-Dec 2026 | 6.9% @7.61, -48% (102) | 19.4% @7.62, +47% (72) |

Honest read: on held-out data the hit rate is lower (14.0 -> 12.8 and 13.4 -> 11.7) and the tier is empty on many
more days (Bet365 pool: 78 of 336 days filled; wide pool: 273). The only gain is the small real-price sample (72
tickets). Shipped because it is the owner's rule. Today's (2026-12-29) Extreme was replaced by owner request at
13:40 Tehran under this rule, then re-checked with v13 at 13:50 (see below).

## Every tier strict (v13, 2026-12-29 13:44, Pedi; from the 2026-12-30 combo)
Rule (combo-lib v13): the v12 checks apply to every tier (`strict: true`, quality steps 0 and 2 only), plus the stats
model (when present) at or above the market (`MODEL_TOL` 0) and recent form that points the same way as
the pick (`formAgrees`: each side's share of its last games that would have landed the leg >= prob - 0.25; draw and
"12" pooled over both sides; 1st half totals by average match goals; at least 3 games per side). No qualifying pair =
no picks in that tier. Tennis / NBA legs carry no form data, so the mixed-sports path is off for strict tiers.
The backtests have no form data or stats model, so they test the EV, chance-vs-market and no-relaxing parts only
(`support: () => true`); the form gate is untested. Combo hit @ avg odds, return (tickets), before = v12:

| Tier | Bet365 pool held 25-27: before -> after | wide pool held 25-27 | wide pool train 23-25 | wide, real PM prices Aug-Dec 26 |
|---|---|---|---|---|
| Double | 47.6% (336) -> 40.0% (10) | 55.7% (336) -> 53.4% (247) | 49.9% -> 47.1% (367) | 53.9% -> 50.8% (61) |
| Medium | 34.2% (336) -> 26.4% (72) | 36.9% -> 39.3% (270) | 37.6% -> 33.3% (409) | 37.3% -> 28.6% (70) |
| Hard | 21.4% (336) -> 14.3% (77) | 27.4% -> 22.7% (295) | 24.6% -> 25.2% (444) | 26.5% -> 27.6% (76) |
| Extreme | 12.8% (78) -> 10.3% (78) | 11.7% -> 11.0% (273) | 13.0% -> 12.5% (408) | 19.4% -> 13.9% (72) |

Honest read: on what the backtest can test, requiring EV >= 0 lowers held-out hit rates in most tiers (legs that only
look like value against a soft price lose more often than the sharp price says) and empties many days. Shipped
because it is the owner's rule; the untested form gate is the part meant to lift accuracy, and our own graded legs
(learn loop) are the first real test of it.

Market whitelist check (same run, wide pool): of the markets named, only over 4.5 was outside the whitelist. Adding
`OU:4.5:O`: Double, Medium and Hard unchanged on every split; Extreme train 12.5% -> 12.4% (2 more tickets), held and
real-price splits unchanged. It lowers a tier on train, so it is not added. Under 1.5, over 3.5, 1st half over 1.5,
1X2 home / draw / away, double chance and BTTS were already allowed.

2026-12-29 re-check (owner request 13:46, games after 13:50 Tehran, live prices): Double failed (both 1st half over 0.5
legs at EV -2.0% / -1.1%; Hull v Leeds also under the market and the model) and no Double pair passed, so Double has no
picks; Medium failed (Bristol City v Stoke 1st half over 0.5, EV -1.4%) -> Everton v Man City BTTS yes 1.71 + Watford v
Wolves BTTS yes 1.77 = 3.03; Hard failed (Millwall v Portsmouth BTTS: Portsmouth 1/5; West Brom v Preston BTTS: West
Brom 1/5 and model 47.7% < market 48.7%) -> Bristol City v Stoke BTTS yes 1.94 + Derby v Sheffield United BTTS no
2.15 = 4.17; Extreme (13:40 version) failed (Swansea v QPR 1st half over 1.5: model 38.7% < market 41.2%) ->
Benfica v Sporting 1st half over 1.5 2.53 + Blackpool v Bradford 1st half over 1.5 2.94 = 7.44. All six new legs
re-checked at 13:5x with MODEL_TOL 0 and live prices: all pass.
Dry run of the 2026-12-30 generator (run 2026-12-29 ~14:00 Tehran, prices a day early, 32 matches / 14 analysed):
Double and Medium no picks; Hard Fulham v Arsenal BTTS yes 2.00 + Rangers v Dundee BTTS yes 2.17 = 4.34; Extreme Man
United v Sunderland 1st half over 1.5 2.67 + Aston Villa v Liverpool under 2.5 2.94 = 7.85. The real run uses the
09:30 UTC prices, so the picks will differ.

## No empty tier (v14, 2026-12-29 13:59 Tehran, Pedi; from the 2026-12-30 combo)
Rule (combo-lib v14): every day all 4 tiers get exactly 2 legs from 2 matches, totals and per-leg bands unchanged,
no fixed market pattern. The v13 strict checks still rank first (quality 0 reliable leagues, 2 any league). When no
pair passes them for a tier it falls back one level at a time, taking the safest pair in the band at the first level
that has one (reliable leagues first inside each level): 3 price up to 3% under our chance (normal margin;
`RELAX_EV`), 4 stats model up to 2 pts under the market (`RELAX_MODEL`), 5 form gate relaxed (share >= chance - 35
pts), 6 nothing clearly against it with some form / model data (EV >= -5%, model >= market - 6 pts, form >= chance -
45 pts, chance >= market - 1 pt), 7 the same with only the de-vigged sharp price. The line check (DraftKings move at
most 1 pt against) holds at every level. The tier carries `quality` (level) and `relaxed` (shown on the site), and each
relaxed leg says which check it missed. Only when a tier is still short does the day widen once from 02:30 UTC to
the next 09:30 UTC start (`stats.widened`). Backtests can keep the v13 gate with `selectCombo(..., { relax: false })`.
Why: Pedi restored the 2026-12-29 Double that v13 rejected only for prices 1-2% under fair (the margin) and judged it
a good pick; an empty tier is worse for the product than a clearly marked, well-supported relaxed pair. Not
backtested as a hit-rate gain: the relaxed levels sit between v7 (always filled) and v13 (strict) in the table above.
Dry run of the 2026-12-30 generator with v14 (run 2026-12-29 ~14:15 Tehran, prices a day early, 32 matches / 14
analysed, no widening): Double level 4: Man United v Sunderland 1st half over 0.5 1.36 + St Johnstone v Hearts over
2.5 1.55 = 2.11; Medium level 3: Crystal Palace v Bournemouth BTTS yes 1.65 + Kilmarnock v Falkirk X2 1.70 = 2.81;
Hard strict: Fulham v Arsenal BTTS yes 2.00 + Rangers v Dundee BTTS yes 2.17 = 4.34; Extreme level 3: Dundee United v
Celtic BTTS no 2.78 + Aston Villa v Liverpool under 2.5 2.99 = 8.31. The real run uses the 09:30 UTC prices.

## 2026-12-30 run
- Attempt (candidate, not shipped): shrink BTTS model prob toward market when model-market gap > 8pts (day-1 cause: 3 of 5 losses). No BTTS odds history in bt-data to held-out test, so not shipped blind; revisit when 30+ graded BTTS legs exist in combos index. v15 already removes market lock and same-match reuse risk.
- Actions all green, site 200 on /, /api/combo, /tips/today, /sitemap.xml.

## v17: wider pool, diversification, fill order (2026-12-31, Pedi; from the first combo published after it)
Why: on 2026-12-30 all four tiers lost; 6 of 8 legs were Scottish Premiership, two matches sat in two tiers each (one
0-0 killed two tiers) and the Double was filled on a relaxed step (price up to 3% under fair). Owner direction: widen
the pool instead of relaxing quality, and still fill all 4 tiers every day.

Rules (`selectCombo`, combo-lib v17), every tier 2 legs from 2 matches, totals and per-leg bands unchanged. A tier
takes the first rung that gives it a pair:
- A strict legs (quality steps 0 then 2), matches no other tier uses today, at most 2 legs from one competition per day
- B as A with a backtested filler leg from another sport: tennis match winner in Double / Medium / Hard, NBA
  moneyline in Extreme (v11 held-out: tennis +0.3 / +3.0 / +0.6 pts, NBA Extreme +0.6). Only when football cannot
  fill the tier; it never replaces a qualifying football pair
- C a match another tier uses, only with a different, low-correlation market (`LOW_CORR`: |phi| <= 0.10 between the
  two outcomes on 23,386 matches; e.g. home win + under 3.5, X2 + over 1.5; never over 2.5 + BTTS or over 2.5 + 1st
  half over); D the same without the league cap
- E the v14 relaxed quality levels 3..7, each tried as A, C, D
- F per-leg band lifted (pair total still in range), nothing clearly against each leg (`noContrary`)
- G only on a slate too small for anything above: a used match with any other market family; marked on the leg
- the Double never takes a leg under the fair price at any rung (`fairFloor`, EV >= 0) and a production tier never
  shows a total outside its range, so the Double is the one tier that can stay empty (no fair pair in range at all)
- gatherCombo widens the window to the next 09:30 UTC start when a tier is short or needed E/F/G, and keeps the wider
  pool when it leaves fewer such tiers. ESPN summaries per day 40 -> 80 (more matches analysed on busy days)
- every tier carries `fill` (rung) and `quality`; E/F/G tiers carry `relaxed` text and each such leg says what it missed

Backtest (`v17.mjs`, wide pool as above, no form data so support is not tested). Combo hit @ avg total, flat ROI,
(tickets / days):

| | Double | Medium | Hard | Extreme |
|---|---|---|---|---|
| v16, train 23-25 | 51.3% @2.00, +2.1% (452/519) | 36.0% @2.89, +4.6% (461) | 25.3% @4.66, +16.4% (459) | 10.1% @8.29, -16.9% (447) |
| **v17, train** | 51.6% @2.00, +2.9% (415) | 35.5% @2.88, +1.7% (468) | 22.6% @4.61, +4.3% (468) | 12.7% @8.19, +2.3% (455) |
| v16, held 25-07..26-08 | 51.1% @1.98, +1.2% (223/263) | 45.0% @2.89, +30.0% (231) | 18.7% @4.68, -12.1% (225) | 11.0% @8.34, -10.4% (218) |
| **v17, held** | 51.5% @1.99, +2.1% (202) | 41.6% @2.84, +18.2% (233) | 19.7% @4.61, -9.8% (234) | 11.6% @8.20, -6.6% (225) |
| v16, real PM prices Aug-Dec 26 | 56.8% @1.99, +13.3% (88/117) | 31.7% @2.90, -9.4% (101) | 17.0% @4.53, -22.0% (94) | 13.5% @7.99, +4.8% (89) |
| **v17, real PM prices** | 55.6% @1.98, +10.7% (63) | 26.7% @2.87, -24.8% (101) | 16.8% @4.55, -22.9% (101) | 12.9% @7.95, -1.2% (93) |

Honest read: not a clear gain. Held out + real prices together: Double 52.7 -> 52.5, Medium 41.0 -> 37.1, Hard 18.2 ->
18.8, Extreme 11.7 -> 11.9; train Hard 25.3 -> 22.6, Extreme 10.1 -> 12.7. Medium is the tier that pays for "a match
in one tier only" (it used to share the Double's matches). The Double fills fewer days (fair-price floor: 265 vs 311
held-out tickets) at the same hit rate. Shipped because the diversification rules and the Double floor are the owner's
rules after 30 Dec; the numbers are within noise of v16 (about +-3 pts SE per tier on held out), not a proven lift.
Variants: no league cap (held Extreme 14.2, Hard 17.9, Medium 36.8; train flat) and cap 3 were no better on every
tier; tier order Hard > Medium > Double > Extreme lifted held Hard / Medium but lowered all on train: not shipped.

Markets (wide data, every key graded from FT/HT scores; real vs grid vs Polymarket in Aug-Dec 2026):
under 3.5 70.4 vs 70.3 train, 71.6 vs 70.6 held, 65.9 vs 66.0 PM (calibrated); 1st half under 1.5 65.5 vs 63.8, 66.1
vs 63.9, 63.3 vs 62.8 PM (grid conservative); 1st half under 0.5 29.2 vs 30.8 (grid over-rates). In combos (held +
PM, v17 -> with it): under 3.5 Double 52.5 -> 50.2, Medium 37.1 -> 39.2, Hard 18.8 -> 19.1, Extreme 11.9 -> 12.2 but
train Double 51.6 -> 49.1, Hard 22.6 -> 21.4; 1st half under 1.5 Hard 18.8 -> 17.6; all three Hard 18.8 -> 17.3,
Extreme 11.9 -> 10.9. None is better or equal on every tier, so the whitelist is unchanged. They stay in LOW_CORR so
the table is ready if one passes later. Draw no bet, team totals and corners: no live source prices them for free
(Polymarket soccer types are moneyline, totals, 1st / 2nd half totals, BTTS, spreads), so they can't be offered.

Leagues: the live pool is every ESPN soccer match (`soccer/all`, all competitions ESPN lists, ~67 on a Saturday) that a
source prices (football-data fixtures, Polymarket, Bet365 / DraftKings via ESPN); it was cut at 40 analysed matches,
now 80. Polymarket also lists matches ESPN does not carry (2 Jan 2027: 51 of 168 events: Israeli Premier League,
Serie C, Botola Pro, UAE Pro League, National League South). Those can't be graded from ESPN and have no form data,
so they would only ever reach the weakest rungs; adding them needs a grader that reads Polymarket's own resolution
(not done yet). 2026-12-31 dry run (v17, prices of 06:15 UTC): 11 ESPN matches, 6 priced (Saudi x3, A-League x2,
Taca); the day widens to the A-League morning games and all four tiers fill on rungs F / ED / G / G, each marked.

## v18: Polymarket is the pick universe (2026-12-31, Pedi; from the first combo published after it)
Owner direction: take matches and data from Polymarket directly; any match Polymarket lists qualifies (football, tennis,
NBA; friendlies included), results from the fastest reliable free source with Polymarket's own resolution only as the
fallback. All v17 rules (fill order A-G, one match per tier, max 2 legs per league, Double never under fair) unchanged.

- Fixtures (`pmFixtures`, combo-data): every open Polymarket soccer market in the day's window (gamma `/markets`,
  tag 100350, the six types already read), main event and its "More Markets" event merged by team names + kick-off.
  League name from the event description ("In the upcoming <league> match between"), else the series title.
- Universe: an ESPN match enters the pool only when Polymarket lists it (paired by both team names + kick-off within
  3 h, either order); it keeps all its ESPN data (form, Bet365 / DraftKings, line moves). A Polymarket fixture ESPN
  does not carry (`pmOnly`, de-dup against every ESPN event of the window) comes in as a Polymarket-only match. NBA:
  only games Polymarket prices; tennis was already Polymarket-only. If Polymarket answers nothing (down), the day falls
  back to the v17 ESPN pool so a combo still publishes (`stats.universe`).
- Polymarket-only matches are market-only: probability = the de-vigged Polymarket price through the same goal grid,
  no ESPN summary, no ClubElo / stats model, not a reliable league. The repo's independent-support rule (`legSupport`:
  form agreeing with the pick, or a stats model at or above the market) therefore never holds for them, so they can
  not fill a strict rung (A-D) or relaxed levels 3-6; they reach only level 7 ("sharp market price only, nothing
  against it", `noContrary`), F and G, and the Double still needs EV >= 0. Owner rule 2026-12-29 kept: low odds alone
  are never a reason.
- Grading (`legFinal`): ESPN summary (not asked for Polymarket-only legs) -> LiveScore's free public date feed
  (`prod-public-api.livescore.com/v1/api/app/date/soccer/YYYYMMDD/0`, no key; covers Israel, Morocco, UAE, Iraq, Jordan,
  English non-league ...; `lsFinal`: both team names, kick-off within 90 min, women / youth / reserve sides never
  stand in; FT only; postponed / cancelled / abandoned / after extra time = void as with ESPN) -> Polymarket resolution
  (`pmLegResult`: market closed and finally resolved, prices exactly 1 / 0; a market resolved to a fair price =
  void; per market, so a leg waits while its market is unresolved; still open four days after kick-off = void).
  Legs carry `pmEvents` (and `source: 'polymarket'` for Polymarket-only fixtures). Same grade.yml cadence, watcher and
  results-only guard (no score is written when a leg settles from Polymarket).
- Backtest (`v18.mjs`, combo days 2026-10-01..2026-12-27, 72 days; Polymarket keeps no price history for these
  fixtures before October). Polymarket-only pool: 4,417 fixtures not in football-data, priced at their last
  Polymarket price before 09:30 UTC, graded from Polymarket's resolution, no support (football-data legs pass support as
  in v17.mjs). Combo hit @ avg total, flat ROI (tickets / days):

| | Double | Medium | Hard | Extreme |
|---|---|---|---|---|
| v17 pool (all football-data matches) | 55.2% @1.98, +10.0% (58/72) | 27.4% @2.80, -24.7% (62) | 19.4% @4.52, -10.5% (62) | 12.1% @7.64, -11.9% (58) |
| v18, Polymarket-listed only | 53.4% @1.98, +6.3% (58) | 26.7% @2.77, -26.9% (60) | 21.7% @4.48, -0.1% (60) | 19.3% @7.62, +41.9% (57) |
| **v18 + Polymarket-only** | 54.2% @1.97, +7.3% (72) | 30.6% @2.73, -18.5% (72) | 23.6% @4.37, +5.7% (72) | 15.3% @7.51, +10.1% (72) |
| tickets with a PM-only leg | 9/15 = 60% | 6/15 = 40% | 4/20 = 20% | 1/21 = 5% |

  Honest read: Polymarket-only matches never displace a supported pair (all their tickets are rung E level 7); they fill
  the 10-14 days per tier the football-data pool left empty or short, so every tier fills every day. Their own tickets
  hit about the tier's fair rate in Double / Medium / Hard and badly in Extreme (1 of 21), but samples are tiny (+-10 pts
  SE). The listed-only Extreme jump is noise (57 tickets). Caveats: the PM-only backtest pool also holds leagues ESPN
  carries (MLS, Liga MX ...), which production analyses with ESPN form; historic fixtures have no league name, so the
  2-per-league cap could not be applied to them; liquidity filter = market volume >= $500.
- Fix found on the way: gamma sends `outcomes` as a JSON string, so `pmOffers` never read a spreads market (no
  handicap +1.5 / +2.5 leg was ever offered although the whitelist allows them). Now parsed.

### 2026-12-31 run: no new candidate shipped
Only 2 graded days (15 legs, 4 won); too few to test any selection rule held-out without overfitting. Most frequent causes (BTTS yes model-over-market, same match in two tiers, Scottish clustering) already addressed by v16-v17. Candidate for later (n>=60 legs): block BTTS no / under legs where ours < market. Not tried yet.

## v22: pick window enforced in the selector; market-family cap built, backtested, kept OFF (2027-01-01, Pedi)
Owner asks (2027-01-01): use the whole market menu with a cap on any one market's share of the day's 8 legs (BTTS was
11 of 24 legs on Dec 29-31, about 3 of 10 graded won); picks only 13:00 to 06:00 Tehran.

- Window (rules fix, shipped): the 2026-12-31 combo had two A-League legs kicking off 04:00 and 08:00 UTC on 1 Jan
  (after 06:00 Tehran), from the old widen step (v21 already turned widening off). Now `selectCombo(..., { window: id })`
  drops any match whose kick-off is outside `pickWindow(id)` = [09:30 UTC, 02:30 UTC next day], whatever pool it is
  handed (also a build run before 09:30 UTC, when `eligible` starts at `now`). gatherCombo passes the combo day.
  Backtest pools were already cut to this window (wide/sim.mjs), so the backtest numbers do not move. Tests: v22.test.js.
- Market cap (`marketCap`, `capSkip`, `capFams`; MAX_MARKET_LEGS = 2): built and tested, production MARKET_CAP = 0.
  `v22.mjs` (wide pool, as v17). Combo hit @ avg total (tickets); held = held out 25-07..26-08 + real PM prices Aug-Dec 26:

| variant | Double | Medium | Hard | Extreme |
|---|---|---|---|---|
| before, train | 51.6% @2.00 (415) | 35.5% @2.88 (468) | 22.6% @4.61 (468) | 12.7% @8.19 (455) |
| before, held | 52.5% @1.98 (265) | 37.1% @2.85 (334) | 18.8% @4.59 (335) | 11.9% @8.13 (318) |
| cap 2 all tiers, train / held | 51.6 / 52.5 | 36.3 / 35.9 | 19.0 / 21.8 | 13.0 / 9.1 |
| cap 3 all tiers | 51.6 / 52.5 | 35.5 / 36.8 | 23.3 / 20.9 | 11.0 / 11.9 |
| cap 2, Extreme exempt | 51.6 / 52.5 | 36.3 / 35.9 | 19.0 / 21.8 | 12.1 / 11.7 |
| cap 3, Extreme exempt | 51.6 / 52.5 | 35.5 / 36.8 | 23.3 / 20.9 | 12.1 / 12.9 |
| cap 2 BTTS only | 51.6 / 52.5 | 35.9 / 36.5 | 20.3 / 19.7 | 12.3 / 12.9 |
| cap 2 BTTS only, Extreme exempt | 51.6 / 52.5 | 35.9 / 36.5 | 20.3 / 19.7 | 12.7 / 12.9 |

  Rejected: every variant lowers at least one tier on held out or train (closest, cap 3 with Extreme exempt: held Medium
  37.1 -> 36.8, train Extreme 12.7 -> 12.1; Hard +2.1 held). Cap 2 on all tiers costs Extreme 2.8 pts held. Limits of
  this test: the wide pool has no handicap (AH) prices and no BTTS form filter (support = true), so it can not show
  the live BTTS over-use or whether +-1.5 handicaps would replace it. Next: price AH +-1.5 from football-data Pinnacle
  AH closing lines / oddshistory.io (SOURCES.md #1-2), add them to the wide pool, rerun v22.mjs.
- 1X2 / AH weight change: not attempted (no AH history in the pool; 1X2 is already whitelisted and unrestricted).

## v23: 3-leg tiers, market mix, 1X2 / DC at Polymarket, postponed = void (2027-01-01, Pedi; from the 2027-01-02 combo)
Owner (2027-01-01 23:03 Tehran, after all four tiers lost with 4 of 8 legs BTTS and Colchester v Rotherham
postponed but still "Awaiting"): settle postponed legs; mix every market instead of locking onto one (never any
match-result or double-chance pick); every tier exactly 3 legs from 3 matches, total ranges unchanged. Published days
are never changed (2027-01-01 and before keep 2 legs; only its grading moved).

- Why 1X2 / DC were never picked: `bestOffers` kept the LOWEST quote per leg, so a match result or double chance
  always carried Bet365 / DraftKings margin (5-8%) and failed the EV >= 0 check, while BTTS and half totals are priced
  only by Polymarket (about 1% spread) and passed on the goal grid's own error. DC had no Polymarket price at all.
  Fix: `pmOffers` reads double chance from the moneyline's No side (No on the away win = 1X, etc.), and `PM_FIRST`
  (1X2, DC) takes Polymarket's quote over the bookmakers' whenever Polymarket has one.
- 3 legs (`TIERS3`, `comboFormat(day)`, from `THREE_FROM` = 2027-01-02): per-leg bands Double 1.15-1.45, Medium
  1.25-1.80, Hard 1.40-2.30, Extreme 1.65-2.70 (about the cube root of each total range, widened). `bestSet` does
  3-leg sets (third leg found by binary search on the odds the total needs). A thin slate that dead-ends (an early tier
  takes the last market a later tier needed) is re-run with the empty tier first; fewer empty tiers wins.
- Mix (`FAM_CAPS`, `MIX_NEED`, `FAM_TIERS`), every rung, all 12 legs together: at most 1 BTTS leg a day (never broken,
  even on rung G), no other family above 3 legs (so a full day has at least 4 families), and while the day has no
  1X2 / DC leg a tier first looks for a set with one and takes it when it fills at the same rung as without.
  The BTTS slot belongs to Hard (tuned below).
- Backtest `v23.mjs` (wide pool as v17 / v22; 1X2 / DC Polymarket prices modelled at the de-vigged chance, 0.5c ticks,
  on the same 60% / listed matches as the other Polymarket keys, since Polymarket keeps no moneyline history; support
  check not testable, no AH in the pool). Combo hit @ avg total (tickets / days); held = held out + real PM prices:

| variant | Double | Medium | Hard | Extreme |
|---|---|---|---|---|
| **v22 2-leg (before), train** | 51.6% @2.00 (415/519) | 35.5% @2.88 (468) | 22.6% @4.61 (468) | 12.7% @8.19 (455) |
| **v22 2-leg (before), held** | 52.5% @1.98 (265/380) | 37.1% @2.85 (334) | 18.8% @4.59 (335) | 11.9% @8.13 (318) |
| 2-leg + PM 1X2/DC, held | 51.3% @1.94 (279) | 37.1% @2.81 (334) | 17.6% @4.55 (335) | 12.9% @7.75 (325) |
| 2-leg + PM 1X2/DC + mix (BTTS 1, fam 2 of 8), held | 52.3% (279) | 37.4% (334) | 15.5% (335) | 13.3% (324) |
| 3-leg, Bet365 1X2/DC, no mix, held | 56.2% @1.99 (217) | 37.3% @2.97 (303) | 21.2% @4.51 (312) | 10.9% @7.86 (302) |
| 3-leg + PM 1X2/DC, no caps, held | 51.3% @1.98 (234) | 40.5% @2.87 (304) | 24.7% @4.43 (312) | 12.2% @7.60 (303) |
| 3-leg + mix, BTTS slot free, held | 51.3% (234) | 40.8% (306) | 19.0% (310) | 13.6% (301) |
| **3-leg + mix, BTTS slot in Hard (v23), train** | 51.8% @1.98 (371/519) | 37.2% @2.77 (444) | 24.9% @4.44 (445) | 14.2% @8.02 (438) |
| **3-leg + mix, BTTS slot in Hard (v23), held** | 52.6% @1.98 (234/380) | 42.1% @2.78 (304) | 24.0% @4.50 (312) | 14.2% @7.95 (303) |

  Leg hit rates (v22 -> v23, held): Double 70.9 -> 80.3, Medium 59.6 -> 73.5, Hard 44.9 -> 62.8, Extreme 35.1 -> 54.3
  (shorter legs, three of them). Market share of legs held (v22 -> v23): BTTS 27.4 -> 6.9%, OU 34.5 -> 26.4, H1OU
  19.7 -> 17.7, 1X2 12.1 -> 22.9, DC 6.3 -> 26.1; days with a 1X2 / DC leg 66.6 -> 82.6%, days with > 1 BTTS 66.1 -> 0%.
  Tuning: with the BTTS slot open to the first tier that wants it, Hard fell 24.7 -> 19.0 held (BTTS cap alone: 20.3);
  kept to Hard it is 24.0 and every tier is at or above v22 on train and held. Slot in Extreme: Hard 22.9, Extreme
  14.0; Medium or Hard: Hard 18.7. Honest read: v23 is at or above v22 on every tier in both splits (held Double +0.1,
  Medium +5.0, Hard +5.2, Extreme +2.3; train +0.2 / +1.7 / +2.3 / +1.5), within about +-3 pts SE per tier except the
  Medium / Hard lift. Caveats: the Double fills fewer days in the backtest (234 vs 265 of 380 tickets: three fair legs
  in 1.15-1.45 are rarer; production fills it on later rungs), 1X2 / DC Polymarket prices are modelled, and the pool
  has only 5 families (days with >= 4 families 72% held, because of unfilled tiers).
- Postponed (combo-daily `gradeDay`): a postponement listed by ESPN AND LiveScore ("postponed" at both), with no final
  anywhere (Polymarket resolution included), is void as soon as the match is due (FINISH_MS), with `voidReason`
  'postponed'; the app and tips pages show "Void · postponed". "Cancelled" / "abandoned" keep the v19 36 h wait
  (Tijuana v Juarez was listed cancelled by both and was played). A tier with a void leg is settled on its other legs
  (standard accumulator rule; `settled` = odds with the void leg at 1.00, the published `total` never changes); the
  daily re-check still turns a void leg into its real result if a final turns up. Pre-publish: `offMatches` drops any
  pool match ESPN's summary or LiveScore's date feed already lists as off (ESPN scoreboard status was checked before).
- 2027-01-01 regraded: Colchester v Rotherham Over 1.5 void (postponed); Double still lost (Preston +2.5 lost 7-1); all
  four tiers lost.
- Dry run 2027-01-02 (prices of 2027-01-01 ~20:10 UTC, 96 analysed): Double DC 1X + AH +1.5 + Over 1.5 = 1.90; Medium
  Over 1.5 + DC 1X + AH +2.5 = 2.70; Hard DC 12 + AH +1.5 + BTTS yes = 4.23; Extreme 1st half over 1.5 + away win +
  Over 2.5 = 8.60. Families: DC 3, AH 3, OU 3, BTTS 1, H1OU 1, 1X2 1.

## v24 ablation: what lowers and what raises the hit rate (2027-01-02, Pedi: "remove whatever makes accuracy low")
`v24.mjs` runs the v23 production selection (3 legs a tier, market mix, BTTS slot in Hard, 1X2 / DC at Polymarket)
on the same wide pool and splits, changing ONE thing per variant (or two, named "A + B"). train = 2023-24 + 2024-25
(519 combo days), held = 2025-07..2026-08 + Aug-Dec 2026 real Polymarket prices (380 days). Cells: combo hit % (filled
tickets), change vs v23 in points. SE of one tier's rate is about +-2.5 pts (Double / Medium) and +-2 pts (Hard / Extreme),
so a change under about 3 pts is noise unless train and held agree. Reproduce: `wide/altsrc.py` (de-vigged prices
from the CSVs, alt.json), `wide/altpool.mjs` (alt-basis pools), then `node scripts/backtest/v24.mjs "<variant>"`.
Alt-basis pools keep every offered price (Bet365, real and synthetic Polymarket) tied to the Betfair grid (`p0` in
`wide/sim.mjs`), so only "our chance" changes.

### 1. Price sources as a probability (log loss, lower = sharper; 9,358 matches that carry all five)
| 1X2 source | train 23-25 (6,724) | held 25-27 (2,634) | OU 2.5 train (6,421) | OU 2.5 held (2,550) |
|---|---|---|---|---|
| Pinnacle pre-close (PS) | **0.99373** | **1.00406** | **0.67614** | 0.68233 |
| market average | 0.99427 | 1.00442 | 0.67613 | **0.68223** |
| Bet365 | 0.99519 | 1.00430 | 0.67644 | 0.68262 |
| goal grid (production) | 0.99843 | 1.00712 | 0.67680 | 0.68264 |
| Betfair Exchange (production basis) | 1.00048 | 1.00735 | 0.67692 | 0.68273 |
Betfair Exchange, the basis production fits the grid to, is the least sharp 1X2 / OU 2.5 price in both splits, and
Pinnacle the sharpest. BUT the live football-data `fixtures.csv` carries no Pinnacle columns (checked 2027-01-01:
PSH absent, BFE in 130 / 132 rows, Avg in 132 / 132), so only the market average could be switched in live.

### 2. Ablation table (combo hit %, tickets, change vs v23)
| variant | train Double | Medium | Hard | Extreme | held Double | Medium | Hard | Extreme |
|---|---|---|---|---|---|---|---|---|
| **v23 (production before)** | 51.8 (371) | 37.2 (444) | 24.9 (445) | 14.2 (438) | 52.6 (234) | 42.1 (304) | 24.0 (312) | 14.2 (303) |
| basis Pinnacle (grid) | +2.1 | +1.2 | +0.3 | -0.8 | -0.1 | -5.3 | -5.3 | -1.7 |
| basis market average (grid) | +3.7 | +0.2 | -2.4 | -0.9 | -1.6 | -4.9 | -1.0 | -0.7 |
| basis Pinnacle, direct de-vig 1X2/DC/OU2.5 | +2.5 | +6.0 | -0.1 | -0.1 | +1.5 | -3.0 | +0.5 | -0.7 |
| basis average, direct de-vig | +3.4 | +1.7 | -1.3 | -3.6 | +2.9 | -4.2 | -1.6 | -2.3 |
| basis Betfair, direct de-vig | +5.8 | -0.6 | -0.9 | -1.1 | -1.7 | -5.1 | +1.3 | -1.6 |
| no Polymarket at all (Bet365 only) | Double empty | -2.4 | -5.0 | -2.5 | Double empty | -11.3 | -4.7 | -2.2 |
| no Polymarket 1X2/DC price (Bet365 margin) | -1.0 | +2.0 | -2.8 | -0.8 | +1.4 | -5.1 | -3.8 | -0.1 |
| no Hard fairPm (grid chance in Hard) | 0 | -0.2 | -2.0 | +0.5 | 0 | -0.7 | +0.6 | +1.0 |
| no EV gate (price ignored) | +1.2 | -1.4 | -0.3 | +3.2 | -1.0 | -1.5 | +0.9 | -4.7 |
| EV >= 0 on every leg (no negative-EV fallback) | -0.1 | -0.2 | -4.2 | +2.3 | +0.5 | -1.2 | -7.0 | -0.4 |
| no relaxed fallbacks (tiers may stay empty) | -0.1 (364) | -0.4 (378) | -0.8 (336) | +0.3 (166) | +0.5 (232) | -0.6 (246) | +1.8 (232) | +0.3 (117) |
| reliable leagues only (no smaller-league steps) | +0.1 | +1.1 | -4.0 | -0.8 | -0.6 | -0.8 | +1.3 | -2.6 |
| form gate, production legSupport on last 5 | -1.1 | +2.8 | +0.1 | -1.6 | 0 | -1.5 | +1.2 | 0 |
| form as contrary check only | 0 | -0.8 | -0.4 | +0.9 | 0 | +0.1 | +0.6 | -1.0 |
| learn-style calibration (10 buckets, cap 3, train-fitted) | -2.2 | +4.2 | +1.0 | -1.6 | -3.4 | -0.4 | +1.2 | -4.3 |
| full calibration (20 buckets, every key) | -0.2 | +6.9 | -0.7 | -0.5 | -0.5 | -0.1 | -0.3 | -4.7 |
| calibrate 1X2 only (favourite-longshot) | -1.8 | +4.0 | -1.5 | -0.2 | +2.1 | -3.5 | -0.4 | -0.7 |
| calibrate 1X2 + DC | -0.7 | +5.0 | +1.1 | -0.9 | +1.5 | +0.2 | -0.3 | -1.7 |
| drop OU 1.5 over | -0.3 | +1.0 | -5.1 | -3.2 | -1.6 | -11.8 | -4.5 | -3.3 |
| drop 1st half over 1.5 | +0.8 | +0.2 | -0.9 | -0.2 | -1.3 | -1.2 | +0.6 | -0.7 |
| drop league D2 | -0.4 | +0.4 | +1.7 | -0.2 | +2.8 | -1.0 | +0.7 | -1.3 |
| drop leagues D2 + E1 | -1.0 | 0 | +1.6 | -0.1 | +1.1 | -0.1 | -1.2 | -0.8 |
| drop the draw | 0 | 0 | -0.1 | +1.4 | 0 | +0.2 | +0.5 | +0.2 |
| **calibrate the draw only (shipped, DRAW_CAL)** | 51.8 (371) 0 | 37.2 (444) 0 | 25.1 (443) +0.1 | 14.4 (439) +0.2 | 52.6 (234) 0 | 42.3 (305) +0.2 | 24.4 (311) +0.4 | 14.6 (301) +0.4 |
| draw calibration + form gate vs form gate alone | 0 | 0 | +0.1 | -0.1 | 0 | +0.2 | +0.1 | +0.1 |

### 3. Calibration (is "our chance" right?)
- Picked tickets hit at (or a bit above) their stated chance: v23 held predicted -> actual Double 52.3 -> 52.6, Medium
  36.9 -> 42.1, Hard 22.6 -> 24.0, Extreme 13.2 -> 14.2 (train 52.0 -> 51.8, 36.9 -> 37.2, 22.9 -> 24.9, 13.2 -> 14.2).
  Picked legs by chance bucket (held): 0.5-0.6 55.0 -> 57.5 (644), 0.6-0.7 65.8 -> 67.8 (769), 0.7-0.8 74.6 -> 74.9
  (1,030), 0.8-0.9 83.3 -> 82.7 (520). Nothing is systematically over-stated.
- Pool (all legs with chance 0.35-0.90, train / held, hit minus predicted): grid over-rates over 1.5 goals
  (-1.1 / -1.0, n 13.5k / 9.6k) and 1st half over 1.5 (-1.0 / -2.1), under-rates 1st half over 0.5 (+1.6 / +1.4) and home /
  away wins (+1.0 / +0.9, +1.6 / +0.6: the proportional de-vig under-rates favourites) and over-rates the draw (26.8% vs
  26.2% drawn, n 13,649; held 26.6 vs 26.2, n 9,742). Correcting all of them (full calibration) still cost Extreme 4.7
  pts held: the "safest set" then chases the corrected legs inside the same band.
- Leagues, picked legs, hit minus predicted, train / held: 2. Bundesliga (D2) -3.4 (263) / -3.0 (181), Championship (E1)
  -1.8 (497) / -2.3 (335), League Two (E3) -1.3 / -6.2 (208 / 130); everything else mixed or positive. Dropping them did
  not keep every tier (table), so no league is excluded.
- Fill rung: no relaxed rung is below its chance in both splits across tiers; Hard rung C (shared match) 18.9% (37) /
  19.0% (21) vs 22.1 / 21.0 predicted is the one to watch (too few tickets to act).

### 4. Verdict
- Shipped (combo-lib `DRAW_CAL`, `drawCal`, applied to the draw leg's market AND final chance on a Betfair / average
  basis; tests/v24.test.js): the only variant with every tier at or above v23 held out AND on train. Held Double 52.6 =
  52.6, Medium 42.1 -> 42.3, Hard 24.0 -> 24.4, Extreme 14.2 -> 14.6; train 51.8 = , 37.2 = , 24.9 -> 25.1, 14.2 -> 14.4.
  Honest size: 1 ticket per tier; it fixes a real bias (draw over-rated in both splits) but is not a visible lift.
- Kept because removing them hurt: Polymarket prices (Bet365-only: Medium -11.3 held, Double never fills), Polymarket
  1X2 / DC price (Medium -5.1, Hard -3.8 held), over 1.5 goals (Medium -11.8 held), relaxed levels and smaller leagues
  (removing them: Hard -4.0 / Extreme -2.6 or empty tiers), negative-EV fallbacks (EV >= 0 everywhere: Hard -7.0 held),
  Hard fairPm (Hard -2.0 train), the EV gate (Extreme -4.7 held without it), Betfair basis (no alternative kept every tier;
  Pinnacle is not in the live feed).
- Not adopted: every calibration wider than the draw (learn-style cap 3 costs Double -3.4 and Extreme -4.3 held, so the
  weekly learn loop's neutral learned.json is right), league / market exclusions, form-gate changes (mixed both ways;
  the owner's v13 form rule stays).
- Not testable on history (no record in the pool): FPL injury nudge, Open-Meteo weather nudge (cap 1.5 pts), DraftKings
  line nudge (cap 2 pts), stats-model gate. Own graded legs so far (learn-log, 2027-01-01): line nudge n = 17, log loss
  0.5365 with vs 0.5370 without; weather n = 1; injury n = 0. Kept; re-judge at 200+ own legs.
- Why "accuracy" stays where it is: a 3-leg ticket at total odds T wins about 1 / T when the price is fair (Double
  1.90-2.20 -> ~50%, Medium ~36%, Hard ~22%, Extreme ~12.5%). v23 already sits at or above that ceiling on held out; no
  signal in this pool beats the sharp market by enough to lift it further. Four lost days in a row happen by chance for
  Hard about a third of the time (0.76^4).
- learn.yml: `evaluate` (scripts/learn/learn-lib.mjs) now scores with the production format (comboFormat(THREE_FROM):
  3-leg tiers + v23 mix) instead of the 2-leg tiers.

### Run 2027-01-02 (10:00 Tehran)
- Actions all green (combo, grade 03:46, test, pages); site 200 on all 4 paths. No new graded legs since v24 (index: 4 days, 14/31 legs), so no new evidence: attempt = none shipped, re-test waits for the 2027-01-02 3-leg day. Next data upgrade still Pinnacle +-1.5 / 1X2 closing.
