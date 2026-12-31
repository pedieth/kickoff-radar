# Kickoff Radar

<p align="center">
  <img src="docs/img/embed.png" alt="Kickoff Radar" width="640">
</p>

<p align="center">
  <b>Big Polymarket football trades as they happen, with each wallet's football track record.</b><br>
  <a href="https://kickoff-radar.pages.dev">Open the app</a> ·
  <a href="https://farcaster.xyz/pk">Farcaster mini app by @pk</a>
</p>

## What it does

- Live feed of football trades over $500, $1k or $5k, refreshed every 30 seconds.
- A football record for every wallet: resolved bets, win rate and PnL.
- **Sharp** wallets (20+ resolved bets, 60%+ won) are highlighted, with optional browser alerts when one trades.
- Every row is the taker side of a fill, so resting maker orders don't show up.
- **Combo** tab: a Daily Combo published every day at 13:00 Iran time (09:30 UTC), fixed for 24 hours, with a graded public history and hit rates.
- Runs as a Farcaster mini app too: cast the link and it opens in the feed.

<p align="center"><img src="docs/img/screenshot.png" alt="Kickoff Radar feed" width="360"></p>

Plain HTML, CSS and JavaScript. No framework, no build step, no API keys. A small Pages worker (`docs/_worker.js`) serves light, edge-cached lists so phones never download Polymarket's full event JSON.

## How it works

Everything runs in the browser against Polymarket's public APIs:

- **Gamma API** (`gamma-api.polymarket.com`): `/events/keyset?tag_slug=soccer` gives the open football events. The Today tab reads every event kicking off on the chosen day (plus 4 hours each side) (`end_date_min`/`end_date_max`), with no volume cutoff. Events for the same game (main market, "more markets", exact score, corners…) share the slug up to its date, so their volume is summed per match. The match price always comes from the 1X2 (moneyline) event; a game without one shows no price. `/sports` gives the league codes tagged as soccer, which is how trades are recognised as football (event slugs start with the league code, e.g. `epl-ars-che-2026-11-08`).
- **Data API v2** (`data-api.polymarket.com/v2`): `/trades` for the global big-trade feed (`filter_type=CASH`) and per-event trades, with a `_` parameter that changes every 30 seconds so the CDN never serves a stale page; `/positions` (`CLOSED` and `REDEEMABLE`) for wallet records.

### Light lists

The app used to pull about 4 MB from gamma on every open (around 59 MB of JSON once decompressed) just to learn ~400 football slugs, and the Today tab ~7 MB more every two minutes. Now:

- **`/api/slugs`**: league codes + known soccer slugs, ~15 KB, cached 15 min at the edge and 30 min in `localStorage`.
- **`/api/events`** and **`/api/moneyline`**: one gamma page each (events without markets, then only the 1X2 markets) for the chosen day, slimmed to the fields the app reads, cached 90 s. Each call parses at most one gamma page, so the worker stays well inside its CPU budget.
- **`/api/scores`**: a slim ESPN scoreboard, cached 30 s.
- **`/api/fpl`**: Premier League injuries and suspensions from FPL, ~6 KB instead of ~1.8 MB, cached 1 h.
- **`/api/combo`**: the current Daily Combo (the published file, else a stand-in build), cached 10 min.
- Today refreshes every minute only while a game is live or about to kick off, otherwise every 5 minutes.

If the worker can't be reached, the app makes the same calls straight to gamma (with `include_markets=false`) and ESPN, so nothing breaks; it is just heavier.

### Relay

If Polymarket can't be reached directly (a network or CORS error), requests go through the worker relay at `/pm/gamma` and `/pm/data` for five minutes, then direct is tried again. A timeout or a 429 never moves the app onto the relay.

One definition, so the numbers are not a mystery:

- **Football record**: a wallet's positions on football markets that have settled at 0 or 1. A bet counts as won if its total PnL is positive. For very active wallets only the most recent 2,000 closed positions are read, marked "(recent)". If a record can't be fetched it shows "—" rather than a guess. Records are cached in `localStorage` for 4 hours and fetched only for rows that scroll into view, two at a time.

## Daily Combo

Since 2026-12-29 every tier is exactly **2 legs from 2 different matches**, and a tier is a range of the pair's total odds (each leg also inside a per-leg band so the pair stays balanced):

| Tier | Total odds | Each leg |
|---|---|---|
| Easy | 1.90–2.20 | 1.30–1.62 |
| Medium | 2.60–3.50 | 1.40–2.10 |
| Hard | 4.00–6.00 | 1.85–2.75 |
| Extreme | 7.00–10.00 | specialty pair: a draw + over 2.5 goals (any leg odds); else 2.40–3.80 |

Inside a tier the pair with the highest joint probability in range wins (ties: higher edge, two competitions, two kick-off times, daily seed). Quality steps, strictest first, and a tier takes the first that can fill it: (0) reliable competition (UCL/UEL/UECL, top five, Eredivisie, Primeira, Championship, Belgium, Turkey, Scotland, 2. Bundesliga, NBA, ATP/WTA), EV ≥ −2%, DraftKings line not moving more than 1 pt against, stats model not more than 6 pts below the market; (1) reliable, EV ≥ −5%; (2)/(3) the same for any competition; (4) any per-leg odds, EV ≥ −5%, total still in range; (5) EV ≥ −8% in range; (6)/(7) nearest total to the range. A relaxed leg says "thin day: …" in its reason and the step is in `tier.quality` / `stats.quality`. A match is shared between tiers only when no unused pair exists at that step; one match alone can't fill a tier (it stays empty, logged as SHORT). Days before 2026-12-29 keep their own rules (3 legs, Extreme 2, per-leg bands) and the app shows each day's own range. Extreme (from 2026-12-29) is a football specialty pair: a draw in one match and over 2.5 goals in another (`TIERS[3].pattern`), through quality steps 0–5 with no per-leg band; only when no such pair fits 7.00–10.00 does it fall back to the generic pick above. Each of its legs says "Extreme specialty: …" in its reason and the tier carries `pattern`. Backtest: `scripts/backtest/two-legs.mjs`.

**Other sports** (`docs/js/combo-sports.js`, daily Action only): tennis match winner (ATP, WTA) may be a leg at 1.10–1.39 or 1.70 and up; NBA moneyline at 2.00 and up (the per-leg price bands where each tested well). Probability = the de-vigged sharp market (Polymarket mid when liquid, else DraftKings from ESPN), ranked together with football by probability under the same MIN_EV rule and one leg per event. Tennis needs a Polymarket price; a player who retired or gave a walkover in the last 14 days is skipped; a retirement or walkover in the match itself is void. NBA injuries (ESPN), back-to-backs and tennis matches this week are shown and recorded in each leg's `sig.f` as info only (none beat market-only on held-out combos). Graded at the 03:00 UTC run from ESPN (NBA summary, tennis scoreboard). Spreads, totals, WNBA, EuroLeague and college basketball are off (see `scripts/backtest/README.md`, "Other sports").

How each pick's probability is made (`docs/js/combo-lib.js`):

1. **Sharp market base.** 1X2 and over/under 2.5 from [football-data.co.uk](https://www.football-data.co.uk/fixtures.csv): Betfair Exchange odds, else the average of many bookmakers, with the margin removed (1/odds normalised to 1). Matches it doesn't cover use Polymarket's 1X2 and O/U 2.5 (mid of a tight book), else Bet365 or DraftKings from ESPN, also de-vigged.
2. **Calibrated score grid.** Expected goals are fitted so a Dixon-Coles grid (rho −0.13) reproduces that 1X2 and O/U 2.5; every other market (double chance, other goal lines, BTTS, first-half goals) is read from the same grid. First-half goals use 45% of the expected goals.
3. **Stats model.** A port of [The Open Model](https://github.com/Hicruben/theopenmodel) `lib/model.ts` (MIT) in `docs/js/model.js`: rating → expected goals → Dixon-Coles. Ratings come from ClubElo when it answers, else from ESPN's table (goal difference per game) and last-five form, with a scoring-tempo factor from the last five games.
4. **Blend.** final = 70% market + 30% model.
5. **Injuries** (Premier League only): FPL `bootstrap-static` absentees, weighted by each player's share of his team's top-11 points and ownership, lower that team's rating (up to 80 Elo) and add 30% of the resulting change again on top. Key absentees are named in the reason ("Arsenal: Saka out"). No injury data exists for other leagues, so nothing is said there.
6. **Absences, log-only** (top five leagues and MLS): the daily Action asks [BigBallsData](https://bigballsdata.com/injuries-api) (free key, repo secret `BBS_API_KEY`) who each team was missing at its latest held match, injuries and suspensions alike. The free feed is retrospective and has no point-in-time history, so it can't be backtested: the counts are stored in each leg's `sig.f` (`absH`, `absA`, `absAge` in days) for the weekly learn step, and never change a probability or a pick. No key, an error or an unknown team name changes nothing.
7. **Line movement.** DraftKings open → close on the moneyline and total: 30% of the implied-probability move toward the pick is added (capped at ±2 points).

Picks: every leg with an offered price (lowest quote across Bet365, DraftKings and Polymarket) inside a tier's range is a candidate. Legs priced clearly worse than our probability (expected value below −5%) are dropped. Tiers take turns picking their most likely remaining leg (probabilities within 0.5 points count as a tie, broken by expected value, then the bigger competition, then a hash seeded by the combo day). Inside a tier, a second leg from the same competition is only taken when nothing else is left.

Publishing and history: `.github/workflows/combo.yml` runs `scripts/combo-daily.mjs` at 09:30 UTC (with early and backup runs). Results come from `.github/workflows/grade.yml` (`scripts/combo-grade.mjs`), which runs every 30 minutes: a leg is checked from 2h15 after kick-off and settled as soon as ESPN has the final score; a run that finds a leg about to finish stays up (up to ~5.5 h) and grades it then, because GitHub delays or drops scheduled runs for hours. Runs with nothing due stop at once and commit nothing; grading only ever writes results (picks, odds and order are guarded). The daily job also grades every pending leg from ESPN final scores, writes the new day to `docs/data/combos/YYYY-MM-DD.json` once (never overwritten) and rebuilds `docs/data/combos/index.json` with hit rates. The app reads those files from raw.githubusercontent.com, so no deploy is needed. If today's file isn't there yet, `/api/combo` on the Pages worker builds a stand-in and keeps it until the combo day ends.

For info only. 18+. Bet responsibly. No sportsbook links.

**When a leg is void (v19, 2026-12-31).** A "cancelled" or "postponed" status is only a status, never a verdict: ESPN marked Tijuana v Juárez of 30 Dec 2026 canceled although it was played (2-2), and the leg was wrongly voided. Now every football leg is cross-checked against ESPN (also under another event id: same teams, listed day or the days either side, any time), LiveScore (same widened window) and Polymarket's final resolution (events found by team names when the leg carries no ids; the full-time score is read from the resolved team-total ladders). Any final score beats a cancelled status. A leg becomes void only after extra time / penalties (bets settle on 90 minutes), when Polymarket resolves the market to a fair price, when a cancellation is listed and still no source has a final 36 hours after the listed kick-off, or after four days with no answer. A match played in another format (a friendly in three periods) counts its full-time total; no half-time is read from a period. The daily job also re-checks void legs of the last 7 days and corrects any a final score shows were played (`node scripts/combo-grade.mjs --recheck-voids all` for every day); won and lost legs never change.

**NBA and tennis legs (v20, 2026-12-31).** The same rule now covers NBA and tennis. ESPN's postponed / cancelled (or forfeit / suspended) status never voids a leg by itself: the same sides under another ESPN event (listed day or the days either side, any time), LiveScore's basketball / tennis feed (same window) and Polymarket's moneyline resolution (found by both names and the date when the leg carries no ids) are cross-checked, and any final wins. While ESPN still lists the game as scheduled or in play, other sources are matched only within 6 hours of the listed start, since the same sides can meet again a day apart. NBA names must agree by nickname (Lakers never stand in for Clippers). A tennis retirement or walkover settles as the market defines: Polymarket (the basis of every tennis leg) gives a retirement or disqualification to the official winner and resolves a walkover to the last fair price (void), and Polymarket's own resolution, when there is one, decides; legs priced elsewhere keep the old rule (void). Otherwise a leg is void only on a Polymarket fair-price resolution, a listed cancellation with no final 36 hours after the listed start, or after four days. Void NBA and tennis legs of the last 7 days are re-checked by the daily job too.

## Run locally

```sh
python3 -m http.server -d docs
# open http://localhost:8000
```

Tests (Node 20+):

```sh
node --test
```

`node scripts/smoke.mjs` prints a few scored whale trades straight from the live APIs.

## Deploy

The live site is the Cloudflare Pages project `kickoff-radar` (kickoff-radar.pages.dev), deployed from `docs/` (for example `wrangler pages deploy docs --project-name kickoff-radar`). `docs/_worker.js` runs there and serves the site, the Farcaster manifest, the `/pm/*` relay and the `/api/*` lists.


`.github/workflows/pages.yml` runs the tests and publishes `docs/` to GitHub Pages on every push to `main`. `.github/workflows/test.yml` runs the tests on every push and pull request.

`worker/index.js` is a small Cloudflare Worker that serves the same site from the root of `kickoff-radar.pedieth.workers.dev` (it proxies GitHub Pages, so static changes go live through Pages), adds `/.well-known/farcaster.json`, the manifest Farcaster needs for the mini app, and relays the four Polymarket endpoints the app uses. CI does not deploy the worker: changes to `worker/index.js` need `wrangler deploy`.

## Disclaimer

Shows market activity, not betting advice. Big wallets can be wrong or hedging.

Data from Polymarket's public APIs, ESPN, football-data.co.uk, FPL, ClubElo, Open-Meteo and BigBallsData (absences). Not affiliated with any of them.

## License

MIT

---

Built by [@pk](https://farcaster.xyz/pk) · [pedieth](https://github.com/pedieth) · [@Pedi_eth](https://x.com/Pedi_eth)

### Combo v15 (2026-12-30, owner): no market lock, tighter BTTS
- A tier's two legs come from two different markets whenever such a pair qualifies; later tiers prefer markets the earlier tiers did not use.
- Both teams to score stays allowed but is read more strictly: form at half the usual slack, and for "yes" each side scored and conceded in at least 60% of its recent games; for "no" one side failed to score or kept a clean sheet in at least 60%.

### Combo v17 (2026-12-31, owner): wider pool, one match per tier, documented fill order
- A match is in at most one tier per day and one competition gives at most 2 legs per day, while other matches can fill.
- Fill order per tier: A strict, B a backtested tennis (Double/Medium/Hard) or NBA (Extreme) filler, C/D a shared match only with a different, low-correlation market, E relaxed quality, F per-leg band lifted, G (tiny slates) any other market of a shared match. Rungs past D are marked on the tier and its legs.
- The Double never takes a leg under the fair price and no tier shows a total outside its range.
- Up to 80 matches analysed per day (was 40). Details and before/after numbers: `scripts/backtest/README.md` "v17".
