# token-launch-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/PandiChang/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/PandiChang/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A radar for the next token launch worth farming. It reads the sealed DefiLlama snapshot (758 protocols at $5M+ TVL), finds the ones that record no token yet and are not just a wrapped or re-versioned product of one that does, and ranks them by **expected launch value** — what a launch would plausibly be worth, times a base-rate odds index from like-aged, like-category protocols.

Most radars rank by a single point estimate of launch market cap. This one refuses to: every row carries the shrunk P25–P75 range of its category's comparables, a confidence grade, the dollar cost and weekly hours of farming it, and a plain verdict — **Farm now / Watch / Skip** — with the reason spelled out in the detail view. The board answers the only question a farmer actually has: *which of these is worth my next $200 and my next month of evenings?*

## How the model prices a launch (radar-ev1)

Everything is computed from the snapshot's own figures at run time; no protocol is named anywhere in the code, so a future snapshot with future protocols prices itself.

- **Multiple** — the median market-cap/TVL of token-bearing protocols in the same category, winsorized at the market's P90 and shrunk toward the market median when a category has few comparables. The 416 protocols that already have a token are the calibration set, never the ranked set.
- **Momentum tilt** — the protocol's own 7-day TVL change, bounded to ±20%. Growing into a launch counts for something; one noisy week never swamps the rest.
- **Launch odds** — the empirical share of like-aged protocols (tracked days since first listing, in five age cohorts) that already record a token, adjusted by how the category behaves against that base rate.
- **Implied value = TVL × multiple × momentum × odds.** The verdict then weighs that against the farm budget the row itself suggests.

Of the 758 protocols in the snapshot, 198 make the board. The other 560 are accounted for on the page itself: 416 already record a token, and 144 record none but are not launch candidates — each of those is listed with its reason.

## What's in the repo

- `main.ts` — the entrypoint (Node 22, standard library only). Reads the snapshot, builds the board, writes the outputs.
- `lib/model.ts` — the radar-ev1 model: calibration, ranking, verdicts and the six-step farm plans.
- `vendor/makefun-board.ts` — the make.fun board library, vendored unchanged; `buildDossier` comes from here.
- `dashboard/` — the static board. No framework, no network requests; it renders from the `data.js` the program writes beside it.
- `screenshots/` — the board, a protocol detail view, and the Farm-now filtered view.
- `board.json` / `dossier.json` — the outputs of the run recorded in this commit.

## Run it

```sh
node --version   # 22.18 or newer
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input /input
# --input takes the snapshot file itself, or a folder holding snapshot.json;
# /input is where the sealed snapshot sits when make.fun runs the entry.
# Then open out/dashboard/index.html in any browser — it works from file://.
```

The program refuses to write a board that fails its own shape checks (row count, watchlist coverage, monotone implied values, farm-step lengths) — if it prints `radar: board refused`, the snapshot changed shape, not the ranking.

---

<sub>Entered on [make.fun](https://make.fun/?ref=69cxbxgw&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>

<!-- verified locally: board.json regenerates byte-identical from main.ts -->
