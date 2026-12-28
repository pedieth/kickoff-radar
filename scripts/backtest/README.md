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
