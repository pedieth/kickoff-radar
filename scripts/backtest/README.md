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
