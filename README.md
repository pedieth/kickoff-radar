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
- Today refreshes every minute only while a game is live or about to kick off, otherwise every 5 minutes.

If the worker can't be reached, the app makes the same calls straight to gamma (with `include_markets=false`) and ESPN, so nothing breaks; it is just heavier.

### Relay

If Polymarket can't be reached directly (a network or CORS error), requests go through the worker relay at `/pm/gamma` and `/pm/data` for five minutes, then direct is tried again. A timeout or a 429 never moves the app onto the relay.

One definition, so the numbers are not a mystery:

- **Football record**: a wallet's positions on football markets that have settled at 0 or 1. A bet counts as won if its total PnL is positive. For very active wallets only the most recent 2,000 closed positions are read, marked "(recent)". If a record can't be fetched it shows "—" rather than a guess. Records are cached in `localStorage` for 4 hours and fetched only for rows that scroll into view, two at a time.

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

Data from Polymarket's public APIs. Not affiliated with Polymarket.

## License

MIT

---

Built by [@pk](https://farcaster.xyz/pk) · [pedieth](https://github.com/pedieth) · [@Pedi_eth](https://x.com/Pedi_eth)
