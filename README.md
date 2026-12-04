# Token Launch Radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Jake0832/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Jake0832/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Every protocol with no token yet, ranked by what its token would be worth.

Token Launch Radar reads a sealed DefiLlama snapshot (758 protocols, 2026-11-14), scores all 289
pre-token protocols it can rank — the 40-protocol watchlist plus every rankable pre-token protocol
below the floor — and renders a dashboard with the ranked board, a per-protocol detail view with the
model's factor-by-factor breakdown and a 7-step farm plan, a filterable live-token view, and the
model itself.

## The model (radar-2)

Implied value is calibrated from the snapshot's own live protocols, not from a magic constant:

```
implied = round( tvl_usd x live_median(mcap_usd / tvl_usd)
                 x (1 + clamp(change_7d, -40, 60) / 100 x 0.8)
                 x launch_window(age_days)
                 x (1 + 0.04 x min(chains - 1, 6)) )
```

- **Base multiple** — the median market-cap-per-TVL-dollar of the live protocols in the snapshot
  (about 0.20 here). What the market already pays for a TVL dollar.
- **Growth** — 7-day TVL change, clamped, weighted 0.8. A growing TVL is worth more.
- **Launch window** — a hump on age with no token, peaking near two years: a protocol listed a
  month ago is unproven, one that has run five years with no token has most likely decided not to
  launch.
- **Breadth** — each extra chain adds 4%, capped, for multi-chain reach.

No protocol name is special-cased. The dashboard recomputes every row from the same numbers and
says whether it matches the value `board.json` carries.

## Farm plans

Each of the 289 board rows carries a 7-step farm plan derived from its own record — category,
chains, TVL and age decide the action, the capital, the hold and every cost and time. Every step
names what to do, what it costs and how long it takes.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
```

`main.ts` (Node 22, standard library only) reads the snapshot, writes `board.json`, the
dashboard's `data.js`, copies `dashboard/` and `screenshots/`, and writes `dossier.json` with the
vendored make.fun library.

## Links

- Bounty: https://make.fun/bounty/token-radar-01
- Data: DefiLlama protocol index, snapshot 2026-11-14 (sealed input, not shipped here)

Implied values are this radar's own model, never a market price, and farm steps are a plan, not
advice.
