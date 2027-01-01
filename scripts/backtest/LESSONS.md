## PRIORITY from Pedi (2027-01-01)
Over 2026-12-29..31, 24 legs: match winner (home/away) 0 legs, handicap +1.5 only 1 leg, BTTS 11 legs (about 3 of 10 graded won). Pedi wants straight home/away wins and +/-1.5 handicaps actually used. Next upgrade: backtest giving 1X2 (home/away) and handicap +1.5/-1.5 fair priority vs BTTS (and stricter BTTS); ship if no tier's hit rate drops.
Also (Pedi 2027-01-01): tennis and basketball (NBA, Polymarket-listed) may be added as legs if a free data source and a backtest show they lift hit rate; evaluate after the market-mix fix, add only with evidence.
Pedi: do not limit picks to 2-3 market types. Use the whole menu (1X2, double chance, DNB, handicaps, totals, half totals, BTTS, team totals, etc.) and let evidence decide; cap any single market's share of a day's 8 legs.
New sources ranked in scripts/backtest/SOURCES.md (2027-01-01): try Pinnacle closing AH/OU lines already in football-data.co.uk to price 1X2 and +/-1.5 handicap legs, then oddshistory.io, penaltyblog. CLUBELO_URL in combo-sources.js is unused (api.clubelo.com is down); remove or replace, model uses its own rating.

v22 (2027-01-01): pick window 13:00-06:00 Tehran now enforced inside selectCombo (2026-12-31 had A-League legs at 04:00 / 08:00 UTC 1 Jan). Market-family cap (max 2 legs per market across the day) built but OFF: on the wide backtest every cap variant lowered a tier (cap 2: held Extreme 11.9 -> 9.1, Medium 37.1 -> 35.9; cap 3 Extreme-exempt: Medium 37.1 -> 36.8). Pool lacks AH prices and BTTS form filter, so the live BTTS over-use is not reproduced; add Pinnacle AH +-1.5 to the pool, then re-run scripts/backtest/v22.mjs.

# Combo lessons (mistake review)

## Cause tally (update daily)
- BTTS over-use (grid vs Polymarket-only price, no bookmaker margin to beat): 2027-01-01 3 of 4 lost legs (fixed v23 market mix)
- Postponed match left pending: 1 (2027-01-01, fixed v23)
- BTTS yes leg on form-only edge, model far above market (model 61-67% vs market 52-59%): 3 losses (12-29)
- BTTS no leg lost, 2-2 (market-neutral, no edge): 1
- Same match in two tiers (Everton-Man City in Double and Medium): 1 leg lost twice (0-0)
- Market lock (all four tiers 1 market pair) before v15: 12-29 tiers were H1 goals, BTTS, BTTS, H1 goals

- Scottish goals-day clustering (6 of 8 legs on 12-30, all 4 lost): 5 legs lost on one league (12-30)
- Extreme/Hard legs on BTTS no / under with no edge (ours below market): 3 losses (12-30)

## Tier/market tally
Day 1 (12-29): legs 3/8, combos 1/4. Double 1/2 (H1 over 0.5 x2), Medium 0/2 BTTS, Hard 0/2 BTTS, Extreme 2/2 H1 goals (won).

## Lost legs
- 2027-01-01 all four lost; 4 of 8 legs BTTS, 3 of the 4 losing legs BTTS (Watford-QPR yes 0-1, Port Vale-Fleetwood yes 0-1, Blackpool-Doncaster no 2-2). Cause: BTTS was priced only by Polymarket while 1X2 / DC carried bookmaker margin, so the EV gate favoured BTTS. Fix v23: at most 1 BTTS a day (Hard only), no family above 3 of 12, 1X2 / DC at Polymarket price, a 1X2 / DC leg when one qualifies.
- 2027-01-01 Double Colchester-Rotherham Over 1.5 @1.36: match postponed, leg stayed "Awaiting". Fix v23: void as soon as ESPN + LiveScore both list it postponed; pre-publish skip of matches already listed off.
- 2027-01-01 Double Middlesbrough-Preston, Preston +2.5 @1.44, 7-1: 1st v 24th, the underdog handicap against a top side in form; plain variance at 69%, but a big-gap mismatch.
- 12-29 Double Everton-Man City, H1 over 0.5 goals, 1.33, ours 75% vs market 75%, 0-0: high-probability leg, plain variance
- 12-29 Medium Watford-Wolves BTTS yes 1.77, ours 67% vs market 56%, 0-0: model overrates form, ev ~0 so edge was only the model
- 12-29 Medium Everton-Man City BTTS yes 1.71, ours 62% vs market 59%, 0-0: same match as Double, correlated with it
- 12-29 Hard Bristol-Stoke BTTS yes 1.94, ours 61% vs market 52%, 0-3: model over market gap
- 12-29 Hard Derby-Sheffield Utd BTTS no 1.94? 2.15, ours 47% = market, 2-2: no edge at all, forced pick
- 12-30 Medium repeated Double's exact leg (St Johnstone-Hearts Over 2.5 @1.55): selection only avoided used matches, not used picks. Fix v16: the identical pick (match + market key) is never in two tiers (hard rule, tested); same match with another pick is allowed. Medium leg replaced same day by Tijuana-Juarez BTTS yes 1.80 (total 3.06)
- 12-30 all four lost: 6 of 8 legs Scottish (one league's goals day), St Johnstone-Hearts 0-0 killed Double and Hard (over 2.5 + 1st half over 1.5 on one match), Kilmarnock-Falkirk in Medium and Extreme. Fix v17: one match per tier (shared only with a low-correlation market as a later rung), at most 2 legs per league per day, Double never under fair.
- 12-30 Double St Johnstone-Hearts Over 2.5 @1.55, ours 64%, 0-0: low-scoring draw, plain variance; paired with a won H1 leg yet Double lost
- 12-30 Medium Kilmarnock-Falkirk X2 @1.70, ours 58%, 2-1 home win: weak-edge double chance, Medium also had a void Tijuana BTTS leg
- 12-30 Hard St Johnstone-Hearts H1 over 1.5 @2.35, ours 43%, 0-0: same match as Double (fixed by v17 one match per tier)
- 12-30 Hard Aberdeen-Motherwell BTTS no @2.44, ours 41%, 1-1: BTTS no again, no edge
- 12-30 Extreme Kilmarnock-Falkirk BTTS no @2.53, ours 39%, 2-1: same match as Medium, correlated (fixed by v17)
- 12-30 Extreme Dundee United-Celtic Under 2.5 @3.28, ours 31%, 1-2: Celtic away, under against the favourite attack

## v24 ablation lessons (2027-01-02)
- Betfair Exchange (our basis) is the least sharp 1X2 / OU 2.5 price in football-data (log loss 1.0074 held vs Pinnacle
  1.0041, average 1.0044), but swapping the basis lowered held Medium / Hard 1-5 pts; Pinnacle is not in the live feed.
- Polymarket prices are the biggest single help (Bet365-only: held Medium -11.3, Double cannot fill). Never drop them.
- Over 1.5 goals is a load-bearing market (dropping it: held Medium -11.8).
- Forcing EV >= 0 on every leg (no relaxed fallback) cost Hard 7 pts held; wider calibrations cost Extreme 4-5 pts.
- The grid over-rates the draw by ~0.5 pt: shipped DRAW_CAL (train-fitted, tiny, every tier >= v23 both splits).
- Picked tickets hit at their stated chance; tier hit rates sit at the fair ceiling ~1 / total odds. A losing streak of
  4 days is normal variance (Hard ~1/3 of the time), not a broken signal. Judge changes on 300+ tickets, not days.
- Watch list (too few to act): 2. Bundesliga legs -3 pts vs chance in both splits; Hard shared-match rung C ~3 pts under.
