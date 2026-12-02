# NPB Explorer

A Baseball Savant-style explorer for Nippon Professional Baseball, written for English-speaking
fans: percentile rankings, pitch arsenals, spray charts, location heatmaps, leaderboards,
player comparisons, and descriptive MLB hitter comps for every top-squad regular season since 2019.

It is a static site. All rate stats, percentiles, and comp distances are computed in the browser
from pre-built JSON, so there is no backend to host.

## Run it

```sh
npm install
npm run data     # download and cache sources, resolve names, and build all public/data
npm run dev
```

`npm run data` runs five stages you can also run on their own. Raw NPB downloads are about 2 GB;
completed source responses are cached locally to make later builds incremental.

| Script | What it does |
| --- | --- |
| `npm run data:fetch` | Downloads box scores and play-by-play from the data repository's GitHub releases into `.cache/raw`. Skips files that have not changed. |
| `npm run data:names` | Matches players to npb.jp for English names, headshots and bio details. Writes `data/names.json` (committed). Responses are cached in `.cache/npb`. |
| `npm run data:tracking` | Optional separate refresh of NPB+ Hawk-Eye season tracking aggregates (exit velocity, launch angle, hard-hit, barrel, swing and max sprint speed, max and average throw velocity) from the NPB+ GraphQL API. Writes `data/tracking-<year>.json` (committed). |
| `npm run data:build` | Aggregates NPB inputs into `public/data` (about 28 MB across 1,550 small files). Takes about two minutes. When `data/tracking-<year>.json` exists for a season, the measured tracking values are merged into that season’s file. No modeled expected stats: xwOBA needs per-batted-ball data, which NPB does not publish. |
| `npm run data:mlb` | Downloads MLB Stats API and Baseball Savant aggregate inputs by season into `.cache/mlb`. Completed seasons are reused; current-season responses are refreshed. |
| `npm run data:comps` | Adapts both leagues to a common schema, applies park adjustment, shrinkage, normalization and calibration, and writes static comp JSON under `public/data/comps`. |

The full command is equivalent to `data:fetch && data:names && data:build && data:mlb && data:comps`.
Run `data:tracking` separately when the committed tracking aggregates need refreshing. `npm run build`
then builds the static site as a Cloudflare Worker with static assets. `cloudflare.config.ts` serves
`index.html` for unknown paths, so deep links work (and a missing data file comes back as HTML).

## Deployment

`.github/workflows/deploy.yml` rebuilds the NPB data, fetches MLB inputs, generates comps, and
deploys the Cloudflare Worker (`npx cf deploy`) on every push to `main`, once a day, and on demand.
It needs the `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` repository secrets. `npm run deploy`
deploys from a local checkout; run `npm run data` first so `public/data` includes the comps. The Actions cache
includes both `.cache/raw` and `.cache/mlb`. It does not run `data:names` or `data:tracking`: run
those locally and commit `data/names.json` or `data/tracking-<year>.json` when they need updates.
The deployed browser app reads only static JSON; it does not call MLB services live.

## Where things live

- `scripts/build-data.mjs` decodes the play-by-play result codes and writes the NPB JSON. Its detail output includes pitch-family PA in `SeasonDetail.vs` through the `PitchGroupLine.pa` field.
- `scripts/fetch-mlb.mjs` retrieves and validates the aggregate MLB Stats API and Baseball Savant inputs.
- `scripts/build-comps.mjs` builds `public/data/comps/model.json` plus NPB/MLB index files and size-bounded profile shards. The indexes carry model versions and MLB search metadata; the browser loads shards in parallel and reassembles the profiles. Shards stay below Cloudflare's per-asset limit.
- `src/lib/comps` contains the shared adapters, profile pipeline, distance model, ranking, and static-data loaders. `/comps/methodology` documents the formulas and limitations.
- `src/lib/stats.ts` defines every stat: formula, format, direction and tooltip text.
- `scripts/seager.mjs` fits the NPB SEAGER decision model; see [method and checks](docs/seager.md).
- `src/lib/data.ts` loads the JSON and computes league context and percentiles.
- `data/name-overrides.json` holds hand-entered names for players npb.jp could not resolve.

## Data and attribution

NPB play-by-play and box scores come from the Nippon Baseball Data Repository:

https://github.com/armstjc/Nippon-Baseball-Data-Repository

Player names and headshots come from npb.jp. Headshots are linked from npb.jp, not copied.
NPB tracking aggregates come from NPB+.

MLB comp data comes from the [MLB Stats API](https://statsapi.mlb.com/) and Baseball Savant's
[custom batting](https://baseballsavant.mlb.com/leaderboard/custom),
[pitch arsenal](https://baseballsavant.mlb.com/leaderboard/pitch-arsenal-stats?type=batter), and
[Statcast park factors](https://baseballsavant.mlb.com/leaderboard/statcast-park-factors) leaderboards.
This project is not affiliated with NPB, its clubs, or MLB.
