# MLB Hitter Comps Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a static NPB-to-MLB Overall hitter comp finder with automatic best-plus-four rankings, manual MLB pair inspection, signed feature-contribution bars, and a methodology page.

**Architecture:** Aggregate MLB feeds are cached and transformed offline into versioned static JSON. One pure TypeScript model runs in Node for profile building/calibration and in the browser for pair explanations; a Web Worker handles automatic rankings and 200 weight variations. React pages reuse the existing static loader, controls, panels, search behavior, and visual language.

**Tech Stack:** Node 22 TypeScript stripping, React 19, TypeScript 6, Vite 8, React Router 7, existing `csv-parse`, Oxlint, headless Chrome DevTools Protocol.

**Spec:** `docs/superpowers/specs/2026-10-23-mlb-hitter-comps-design.md`

## Global Constraints

- Keep the site static. Do not add a backend, package dependency, test runner, or permanent test/scaffolding files.
- Use `node --experimental-strip-types` for Node execution of shared `.ts` modules and include `.ts` extensions in shared relative imports.
- Use the exact block/feature weights and eligibility rules in the spec. Lower distance is better; never render percent-identical or projection claims.
- Expected stats, zone maps, pitchers, MLB-to-MLB search, translation, and game-block bootstrap are out of scope.
- Use inline `node:assert/strict` checks for TDD. Each implementation slice first runs a concrete failing assertion, then makes it pass.
- Preserve unrelated workspace changes. Never stage `.gitignore`, `package-lock.json`, `vite.config.ts`, `cloudflare.config.ts`, `comparison.md`, or the deletion of `public/_redirects` in feature commits.
- `package.json` is already dirty. Its script edits must remain unstaged unless the user separately approves integrating the pre-existing changes. Task commits list only clean task files.
- Commit each completed task with the shown exact paths. Do not commit generated `public/data` or `.cache` artifacts.

## File Structure

| File | Responsibility |
| --- | --- |
| `scripts/mlb-sources.mjs` | MLB URLs, response parsing, retry/cache helpers |
| `scripts/fetch-mlb.mjs` | Complete Statcast-era MLB download orchestration |
| `scripts/npb-comp-inputs.mjs` | NPB home/away splits and component park inputs from raw box scores |
| `scripts/build-comps.mjs` | Full profile build, calibration, validation, static JSON output |
| `src/lib/comps/types.ts` | Shared source/profile/model/comparison contracts |
| `src/lib/comps/config.ts` | Nine blocks, 44 features, weights, eligibility constants |
| `src/lib/comps/normalize.ts` | Empirical Bayes, robust normalization, smoothing, distribution distance |
| `src/lib/comps/profiles.ts` | Season normalization and trailing-three-season profile construction |
| `src/lib/comps/parks.ts` | Component park regression and home/away event adjustment |
| `src/lib/comps/npb-adapter.ts` | NPB JSON/raw-input to common hitter seasons |
| `src/lib/comps/mlb-adapter.ts` | Cached MLB feeds to common hitter seasons and MLB search metadata |
| `src/lib/comps/distance.ts` | Eligibility, feature/block distance, assessment, signed explanations |
| `src/lib/comps/rank.ts` | Baseline ranks, seeded weight variations, historical calibration |
| `src/lib/comps/model.ts` | Pure public facade for the shared model exports |
| `src/lib/comps/data.ts` | Static comp-file hooks |
| `src/lib/comps/rank.worker.ts` | Background ranking worker |
| `src/lib/comps/useRankings.ts` | Worker lifecycle React hook |
| `src/components/CompChart.tsx` | Signed bars and accessible feature table |
| `src/components/MlbPlayerSearch.tsx` | MLB hitter autocomplete |
| `src/pages/Comps.tsx` | Automatic/manual comp workflow |
| `src/pages/CompMethod.tsx` | Methodology and source/limitation write-up |
| `scripts/build-data.mjs` | Add pitch-family PA to NPB detail output |
| `src/lib/types.ts` | Add pitch-family PA to the existing type |
| `src/lib/data.ts` | Export the existing generic `useLoad` unchanged |
| `src/App.tsx` | Comp/method routes, nav, MLB attribution |
| `src/pages/Player.tsx` | Hitter-only MLB comp action |
| `src/index.css` | Comp cards, signed bars, responsive states |
| `package.json` | MLB/comp data commands; unstaged because it was already dirty |
| `.github/workflows/deploy.yml` | MLB cache and comp build in deployment |
| `README.md` | Data commands, architecture, sources |

---

### Task 1: MLB source acquisition and caching

**Files:**
- Create: `scripts/mlb-sources.mjs`
- Create: `scripts/fetch-mlb.mjs`
- Modify: `package.json:6-16`

**Interfaces:**
- Produces: `parseSavantCsv(text: string): Record<string,string>[]`, `parseParkFactors(html: string): Record<string,string>[]`, and cached `.cache/mlb/{season}/{hitting,vl,vr,home,away,fielding,schedule,custom,pitch,park}.json`.
- Produces: `.cache/mlb/people.json` and `.cache/mlb/sources.json` with fetch timestamps.

- [ ] **Step 1: Write failing parser assertions**

Run:

```bash
node --input-type=module <<'NODE'
import assert from 'node:assert/strict'
import { parseSavantCsv, parseParkFactors } from './scripts/mlb-sources.mjs'
const rows = parseSavantCsv('\uFEFF"last_name, first_name","player_id","pa"\n"Judge, Aaron",592450,679\n')
assert.deepEqual(rows[0], { 'last_name, first_name': 'Judge, Aaron', player_id: '592450', pa: '679' })
const parks = parseParkFactors('<script>var data = [{"main_team_id":"147","index_woba":"100","index_hr":"119"}];</script>')
assert.deepEqual(parks, [{ main_team_id: '147', index_woba: '100', index_hr: '119' }])
assert.throws(() => parseParkFactors('<html>Not found</html>'), /park-factor data/)
NODE
```

Expected: FAIL with `ERR_MODULE_NOT_FOUND` for `mlb-sources.mjs`.

- [ ] **Step 2: Implement parsers and checked fetching**

Use the existing CSV dependency and an explicit park assignment parser:

```js
import { parse } from 'csv-parse/sync'
import { mkdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { ROOT, writeJson } from './lib.mjs'

export const MLB_DIR = join(ROOT, '.cache', 'mlb')
export function parseSavantCsv(text, required = []) {
  const rows = parse(text, { columns: true, bom: true, skip_empty_lines: true, relax_column_count: true })
  if (!rows.length) throw new Error('Savant CSV contains no player rows')
  for (const column of required) {
    if (!(column in rows[0])) throw new Error(`Savant CSV is missing ${column}`)
  }
  return rows
}
export function parseParkFactors(html) {
  const match = html.match(/var\s+data\s*=\s*(\[[\s\S]*?\]);/)
  if (!match) throw new Error('Could not locate park-factor data')
  const rows = JSON.parse(match[1])
  if (!rows.length || !rows[0].main_team_id || !rows[0].index_woba) {
    throw new Error('Park-factor data has an unexpected schema')
  }
  return rows
}
export async function checkedFetch(url, kind, attempt = 1) {
  try {
    const response = await fetch(url, { headers: { 'User-Agent': 'npb-explorer' } })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const text = await response.text()
    if (kind === 'json') return JSON.parse(text)
    if (/^\s*<(?:!doctype|html)/i.test(text)) throw new Error('received HTML instead of CSV')
    return text
  } catch (error) {
    if (attempt === 5) throw new Error(`${url}: ${error.message}`)
    await new Promise(resolve => setTimeout(resolve, attempt * 1500))
    return checkedFetch(url, kind, attempt + 1)
  }
}
```

Add URL builders for:

```text
https://statsapi.mlb.com/api/v1/stats?stats=season&group=hitting&season={year}&playerPool=all&sportIds=1
https://statsapi.mlb.com/api/v1/stats?stats=statSplits&group=hitting&season={year}&sitCodes={vl|vr|home|away}&playerPool=all&sportIds=1
https://statsapi.mlb.com/api/v1/stats?stats=season&group=fielding&season={year}&playerPool=all&sportIds=1
https://statsapi.mlb.com/api/v1/schedule?sportId=1&season={year}&gameType=R
https://baseballsavant.mlb.com/leaderboard/custom?year={year}&type=batter&filter=&min=0&selections={SELECTIONS}&chart=false&x=pa&y=pa&r=no&csv=true
https://baseballsavant.mlb.com/leaderboard/pitch-arsenal-stats?type=batter&year={year}&min=0&csv=true
https://baseballsavant.mlb.com/leaderboard/statcast-park-factors?type=year&year={year}&batSide=&stat=index_wOBA&condition=All&rolling=3&sort=12&sortDir=desc
```

Set `SELECTIONS` exactly to:

```js
export const SELECTIONS = [
  'pa', 'pitch_count', 'z_swing_percent', 'oz_swing_percent',
  'iz_contact_percent', 'oz_contact_percent', 'in_zone', 'out_zone',
  'in_zone_swing', 'out_zone_swing', 'in_zone_swing_miss',
  'out_zone_swing_miss', 'whiff_percent', 'swing_percent',
  'pull_percent', 'straightaway_percent', 'opposite_percent', 'batted_ball',
  'exit_velocity_avg', 'launch_angle_avg', 'hard_hit_percent',
  'barrel_batted_rate', 'avg_swing_speed', 'sprint_speed',
  'n_outs_above_average', 'b_total_swinging_strike',
].join(',')
```

Follow Stats API pagination until `offset >= totalSplits`, using `limit=1000&offset={offset}` and concatenating only `stats[].splits[]`. Reject a Stats response without a `stats` array or a page without `splits`. Save each source as JSON. Parse custom CSV with required columns `player_id,year,pa,pitch_count`; parse pitch CSV with `player_id,pitch_type,pitches,run_value,pa,slg`; parse park HTML through `parseParkFactors`.

- [ ] **Step 3: Verify parser checks pass and add the orchestrator**

Re-run Step 1; expect PASS.

`fetch-mlb.mjs` loops from 2015 through the current calendar year, skips a completed season only when all ten files exist, always refreshes the current season, and fetches bulk people in chunks of 100 IDs after collecting all hitting IDs. If the current calendar year has zero regular-season hitting rows before games begin, skip that year and record the previous nonempty season as latest; an empty historical season is an error.

```js
const START = 2015
const END = Number(process.env.MLB_COMP_SEASON ?? new Date().getFullYear())
const SOURCES = ['hitting', 'vl', 'vr', 'home', 'away', 'fielding', 'schedule', 'custom', 'pitch', 'park']
for (let year = START; year <= END; year++) {
  const complete = SOURCES.every(name => existsSync(join(MLB_DIR, String(year), `${name}.json`)))
  if (year < END && complete) continue
  await fetchSeason(year)
}
await fetchPeople()
writeJson(join(MLB_DIR, 'sources.json'), { generated: new Date().toISOString(), start: START, end: END })
```

Add only this package script for now:

```json
"data:mlb": "node scripts/fetch-mlb.mjs"
```

- [ ] **Step 4: Run the full source build and inspect real joins**

Run `npm run data:mlb` with a 15-minute timeout, then:

```bash
node --input-type=module <<'NODE'
import assert from 'node:assert/strict'
import fs from 'node:fs'
const custom = JSON.parse(fs.readFileSync('.cache/mlb/2025/custom.json', 'utf8'))
const hitting = JSON.parse(fs.readFileSync('.cache/mlb/2025/hitting.json', 'utf8'))
const judge = custom.find(row => row.player_id === '592450')
assert.equal(judge.pa, '679')
assert.equal(judge.year, '2025')
assert(hitting.splits.some(row => row.player.id === 592450 && row.stat.plateAppearances === 679))
for (let year = 2015; year <= new Date().getFullYear(); year++) {
  for (const name of ['hitting','vl','vr','home','away','fielding','schedule','custom','pitch','park']) {
    assert(fs.existsSync(`.cache/mlb/${year}/${name}.json`), `${year}/${name}`)
  }
}
NODE
```

Expected: PASS; no HTML-derived empty sources.

- [ ] **Step 5: Commit source acquisition only**

```bash
git add scripts/mlb-sources.mjs scripts/fetch-mlb.mjs
git commit -m "feat: acquire MLB comp source data"
```

Leave the already-dirty `package.json` unstaged.

---

### Task 2: Versioned model configuration and contracts

**Files:**
- Create: `src/lib/comps/types.ts`
- Create: `src/lib/comps/config.ts`

**Interfaces:**
- Produces: `LeagueId`, `FeatureKey`, `BlockKey`, `HitterSeason`, `HitterProfile`, `ModelConfig`, `CompModel`, `Comparison`, `Explanation`.
- Produces: `BLOCKS`, `FEATURES`, `MODEL_CONFIG`, `MIN_REGULAR_PA=250`, `MIN_FALLBACK_PA=150`, `WEIGHT_VARIATIONS=200`.

- [ ] **Step 1: Write failing configuration invariants**

```bash
node --experimental-strip-types --input-type=module <<'NODE'
import assert from 'node:assert/strict'
import { BLOCKS, FEATURES, MODEL_CONFIG } from './src/lib/comps/config.ts'
assert.equal(BLOCKS.length, 9)
assert.equal(FEATURES.length, 44)
assert.equal(new Set(FEATURES.map(f => f.key)).size, 44)
for (const block of BLOCKS) {
  const sum = FEATURES.filter(f => f.block === block.key).reduce((n, f) => n + f.weight, 0)
  assert(Math.abs(sum - 1) < 1e-12, `${block.key}: ${sum}`)
}
assert(Math.abs(BLOCKS.reduce((n, b) => n + b.originalWeight, 0) - 0.93) < 1e-12)
assert(Math.abs(MODEL_CONFIG.blocks.reduce((n, b) => n + b.weight, 0) - 1) < 1e-12)
assert(!FEATURES.some(f => /xwoba|zoneMap|firstPitch/.test(f.key)))
NODE
```

Expected: FAIL with `ERR_MODULE_NOT_FOUND`.

- [ ] **Step 2: Define source/profile/model types**

Use these exact core contracts; metadata fields may be added only where a later task consumes them:

```ts
export type LeagueId = 'NPB' | 'MLB'
export type Bats = 'L' | 'R' | 'S'
export type BlockKey = 'production' | 'discipline' | 'power' | 'spray' | 'pitchFamily' | 'platoon' | 'defense' | 'running' | 'ageRole'
export type FeatureKind = 'rate' | 'continuous' | 'direct' | 'position' | 'distribution'
export type FeatureKey =
  | 'woba' | 'wobacon'
  | 'chase' | 'zSwing' | 'swing' | 'whiff' | 'zContact' | 'oContact' | 'bbRate' | 'kRate'
  | 'iso' | 'hrRate' | 'xbhRate' | 'ev' | 'la' | 'hardHit' | 'barrel' | 'batSpeed'
  | 'sprayDistribution' | 'goAo'
  | 'fbRv100' | 'brRv100' | 'osRv100' | 'fbSlg' | 'brSlg' | 'osSlg' | 'pitchMixDistribution'
  | 'vsLeftOps' | 'vsRightOps' | 'platoonOpsGap' | 'platoonKGap' | 'platoonBbGap'
  | 'positionMatch' | 'defensiveValue' | 'defensiveWorkload'
  | 'sbAttemptRate' | 'sbSuccess' | 'wsbPerOpportunity' | 'sprint' | 'triplesRate'
  | 'age' | 'paPerTeamGame' | 'height' | 'weight'

export interface RawValue { value: number; n: number; x?: number }
export interface RawDistribution { counts: number[] }
export interface Role { position: string; innings: number; games: number }
export interface HitterSeason {
  league: LeagueId
  playerId: number
  season: number
  teamId: number
  teams: number[]
  teamGames: number
  bats: Bats
  age: number | null
  height: number | null
  weight: number | null
  pa: number
  roles: Role[]
  values: Partial<Record<FeatureKey, RawValue>>
  distributions: Partial<Record<FeatureKey, RawDistribution>>
  parkCoverage: 'full' | 'partial' | 'none'
}
export interface NormalizedFeature {
  raw: number
  z: number
  se: number
  rel: number
  pct: number | null
  n: number
}
export interface ProfileDistribution { rawShares: number[]; shares: number[]; rel: number }
export interface HitterProfile extends Omit<HitterSeason, 'values' | 'distributions'> {
  seasons: number[]
  values: Partial<Record<FeatureKey, NormalizedFeature>>
  distributions: Partial<Record<FeatureKey, ProfileDistribution>>
}
export interface FeatureDef {
  key: FeatureKey
  block: BlockKey
  label: string
  weight: number
  kind: FeatureKind
  format: 'avg' | 'pct' | 'dec1' | 'dec2' | 'signed' | 'int' | 'speed' | 'custom'
  reliabilityGroup?: string
  reliabilityCeiling?: number
}
export interface BlockDef { key: BlockKey; label: string; originalWeight: number; weight: number }
export interface ModelConfig {
  schema: 'overall-1'
  blocks: BlockDef[]
  features: FeatureDef[]
  variations: number
  distributionScales: Partial<Record<FeatureKey, number>>
}
export interface CompModel extends ModelConfig {
  version: string
  generated: string
  calibration: { nearestDistances: number[]; strong: number; usable: number; noComp: number }
  sources: Record<string, string>
}
```

Add the remaining contracts in the same file so worker, chart, and page code use the same shapes:

```ts
export interface FeatureDistance {
  key: FeatureKey
  block: BlockKey
  available: boolean
  weight: number
  typical: number | null
  distance: number | null
  contribution: number | null
  target: NormalizedFeature | null
  candidate: NormalizedFeature | null
  targetText: string
  candidateText: string
}
export interface BlockComparison {
  key: BlockKey
  distance: number | null
  weight: number
  coverage: number
  reliability: number
}
export interface Comparison {
  eligible: boolean
  reasons: string[]
  fallback: boolean
  distance: number | null
  coverage: number
  coreCoverage: Record<'production' | 'discipline' | 'power', number>
  features: FeatureDistance[]
  blocks: BlockComparison[]
}
export interface Explanation {
  comparison: Comparison
  typicalDistance: number
  contributionSum: number
  rank: number | null
  eligibleCandidates: number
}
export interface CandidateRank { playerId: number; season: number; rank: number; distance: number }
export interface RankedCandidate extends CandidateRank {
  profile: HitterProfile
  comparison: Comparison
  medianRank: number
  medianDistance: number
  top5Stability: number
}
export interface RankResult { top: RankedCandidate[]; all: CandidateRank[] }
export interface ProfileDataset { modelVersion: string; profiles: HitterProfile[] }
export interface MlbDataset extends ProfileDataset {
  players: import('../types.ts').PlayerInfo[]
  teams: Record<string, { abbr: string; name: string }>
}
```

- [ ] **Step 3: Encode all weights and eligibility constants**

Create one `FEATURES` entry per row below. `direct` is used for age and sprint, `position` is used only for positionMatch, and `reliabilityCeiling: 0.25` applies only to sprint. All other scalar kinds follow the spec's rate/continuous rules.

```text
production: woba .70 continuous avg; wobacon .30 continuous avg
discipline: chase .20 rate pct; zSwing .10 rate pct; swing .08 rate pct; whiff .18 rate pct; zContact .12 rate pct; oContact .08 rate pct; bbRate .12 rate pct; kRate .12 rate pct
power: iso .30 continuous avg; hrRate .25 rate pct; xbhRate .20 rate pct; ev .07 continuous speed reliabilityGroup=ev; la .04 continuous dec1 reliabilityGroup=la; hardHit .05 rate pct; barrel .05 rate pct; batSpeed .04 continuous speed reliabilityGroup=batSpeed
spray: sprayDistribution .75 distribution custom; goAo .25 continuous dec2
pitchFamily: fbRv100 .15 continuous signed; brRv100 .15 continuous signed; osRv100 .15 continuous signed; fbSlg .10 continuous avg; brSlg .10 continuous avg; osSlg .10 continuous avg; pitchMixDistribution .25 distribution custom
platoon: vsLeftOps .25 continuous avg; vsRightOps .25 continuous avg; platoonOpsGap .20 continuous signed; platoonKGap .15 continuous signed; platoonBbGap .15 continuous signed
defense: positionMatch .30 position custom; defensiveValue .50 continuous signed; defensiveWorkload .20 continuous pct
running: sbAttemptRate .30 rate pct; sbSuccess .20 rate pct; wsbPerOpportunity .20 continuous signed; sprint .15 direct speed reliabilityCeiling=.25; triplesRate .15 rate pct
ageRole: age .45 direct int; paPerTeamGame .30 continuous dec1; height .125 continuous dec1; weight .125 continuous dec1
```

Use block labels `Production`, `Swing decisions and contact`, `Power and contact quality`, `Spray and batted-ball shape`, `Pitch-family profile`, `Platoon shape`, `Position and defense`, `Baserunning and speed`, `Age, body, and playing-time role`. Set each `BlockDef.weight = originalWeight / 0.93`. Set `distributionScales` initially to `{ sprayDistribution: 1, pitchMixDistribution: 1 }`; Task 8 replaces those values with fitted scales.

- [ ] **Step 4: Verify invariants and TypeScript**

Re-run Step 1; expect PASS. Run `npx tsc -b`; expect existing app plus new modules to typecheck.

- [ ] **Step 5: Commit configuration**

```bash
git add src/lib/comps/types.ts src/lib/comps/config.ts
git commit -m "feat: define MLB comp model contract"
```

---

### Task 3: Statistical normalization and smoothing

**Files:**
- Create: `src/lib/comps/normalize.ts`

**Interfaces:**
- Consumes: `RawValue`, `RawDistribution`, `FeatureDef` from Task 2.
- Produces: `median`, `quantile`, `robustScale`, `betaPosterior`, `continuousKappa`, `normalPosterior`, `smoothDistribution`, `jensenShannon`, `fitReliability`.

- [ ] **Step 1: Write failing numeric assertions**

```bash
node --experimental-strip-types --input-type=module <<'NODE'
import assert from 'node:assert/strict'
import { median, quantile, robustScale, betaPosterior, continuousKappa, normalPosterior, smoothDistribution, jensenShannon } from './src/lib/comps/normalize.ts'
assert.equal(median([5,1,3]), 3)
assert.equal(quantile([0,10], 0.25), 2.5)
assert.equal(robustScale([1,2,3,4,5]), 1.4826)
const beta = betaPosterior({ value: 0.5, x: 10, n: 20 }, { p0: 0.2, kappa: 40 })
assert.equal(beta.value, 0.3)
assert.equal(beta.rel, 1/3)
assert(beta.se > 0)
assert.equal(continuousKappa(0.5, 200), 200)
const normal = normalPosterior({ value: 1, n: 100 }, { mean: 0, kappa: 100, betweenVariance: 0.25 })
assert.equal(normal.value, 0.5)
assert.equal(normal.rel, 0.5)
const smooth = smoothDistribution({ counts: [8,1,1] }, { prior: [0.5,0.25,0.25], kappa: 10 })
assert.deepEqual(smooth.shares, [0.65,0.175,0.175])
assert.equal(jensenShannon([0.5,0.5], [0.5,0.5]), 0)
assert.equal(jensenShannon([1,0], [0,1]), 1)
NODE
```

Expected: FAIL with `ERR_MODULE_NOT_FOUND`.

- [ ] **Step 2: Implement the primitives**

Use sorted linear-interpolated quantiles and these exact formulas:

```ts
export function betaPosterior(raw: RawValue, prior: { p0: number; kappa: number }) {
  const x = raw.x ?? raw.value * raw.n
  const alpha = x + prior.kappa * prior.p0
  const beta = raw.n - x + prior.kappa * (1 - prior.p0)
  const total = alpha + beta
  return {
    value: alpha / total,
    se: Math.sqrt((alpha * beta) / (total * total * (total + 1))),
    rel: raw.n / (raw.n + prior.kappa),
  }
}
export const continuousKappa = (reliability: number, typicalN: number) =>
  typicalN * (1 - reliability) / reliability
export function normalPosterior(raw: RawValue, prior: { mean: number; kappa: number; betweenVariance: number }) {
  const rel = raw.n / (raw.n + prior.kappa)
  return {
    value: prior.mean + rel * (raw.value - prior.mean),
    se: Math.sqrt(Math.max(0, (1 - rel) * prior.betweenVariance)),
    rel,
  }
}
export function jensenShannon(p: number[], q: number[]) {
  const entropy = (a: number[], b: number[]) => a.reduce((sum, x, i) => {
    const m = (x + b[i]) / 2
    return sum + (x > 0 ? x * Math.log2(x / m) : 0) + (b[i] > 0 ? b[i] * Math.log2(b[i] / m) : 0)
  }, 0) / 2
  return Math.sqrt(Math.max(0, entropy(p, q)))
}
```

Clamp fitted reliability to `[0.05, 0.95]`, posterior reliabilities to `[0,1]`, and normalize smoothed shares to sum to one. `robustScale` returns `1.4826 * MAD`; when that is zero, return population standard deviation; when that is also zero, return one.

- [ ] **Step 3: Fit feature and distribution reliability from observed records**

`fitReliability(seasons: HitterSeason[])` returns per-league/feature priors:

- Rates: subtract mean binomial sampling variance from weighted player-rate variance; `κ = mean(p0(1-p0)) / max(tau², 1e-8)`.
- Continuous: require at least 30 adjacent player-season pairs; use weighted correlation at the harmonic-weighted median denominator, then `continuousKappa`. Pool only `reliabilityGroup` values across leagues if one league lacks 30 pairs.
- Direct sprint: retain raw value with `se=0` and `rel <= 0.25`.
- Distributions: estimate a positive Dirichlet concentration from category variance; return league-season category shares as `prior`.
- Do not produce a continuous prior when its reliability cannot be estimated. Downstream adapters must leave that feature unavailable.

- [ ] **Step 4: Re-run numeric assertions and lint**

Re-run Step 1; expect PASS. Run `npx oxlint src/lib/comps/normalize.ts`; expect no errors.

- [ ] **Step 5: Commit normalization**

```bash
git add src/lib/comps/normalize.ts
git commit -m "feat: normalize and shrink comp features"
```

---

### Task 4: Trailing profiles and park adjustment

**Files:**
- Create: `src/lib/comps/profiles.ts`
- Create: `src/lib/comps/parks.ts`

**Interfaces:**
- Consumes: Task 2 seasons and Task 3 reliability.
- Produces: `buildProfiles(seasons: HitterSeason[]): HitterProfile[]`.
- Produces: `regressParkFactor`, `adjustHomeAwayEvents`, `PARK_COMPONENTS`.

- [ ] **Step 1: Write failing recency and park assertions**

```bash
node --experimental-strip-types --input-type=module <<'NODE'
import assert from 'node:assert/strict'
import { buildProfiles } from './src/lib/comps/profiles.ts'
import { adjustHomeAwayEvents, regressParkFactor } from './src/lib/comps/parks.ts'
const make = (playerId, season, woba) => ({
  league: 'NPB', playerId, season, teamId: 5, teams: [5], teamGames: 143,
  bats: 'L', age: 27, height: 187, weight: 96, pa: 500,
  roles: [{ position: '3B', innings: 1200, games: 140 }],
  values: { woba: { value: woba, n: 500 } }, distributions: {}, parkCoverage: 'full',
})
const seasons = [2024,2025,2026].flatMap((year, i) => [
  make(1, year, 0.30 + i * 0.02),
  ...Array.from({ length: 29 }, (_, j) => make(j + 2, year, 0.28 + j * 0.003 + i * 0.02)),
])
const profiles = buildProfiles(seasons)
const current = profiles.find(p => p.playerId === 1 && p.season === 2026)
assert.deepEqual(current.seasons, [2024,2025,2026])
assert(Math.abs(current.values.woba.raw - 0.3294) < 1e-12)
assert.deepEqual(profiles.find(p => p.playerId === 1 && p.season === 2024).seasons, [2024])
const adjusted = adjustHomeAwayEvents(
  { homeRuns: 20, doubles: 10 }, { homeRuns: 10, doubles: 20 }, { homeRuns: 2, doubles: 1.25 },
)
assert.equal(adjusted.homeRuns, 25)
assert.equal(adjusted.doubles, 28)
assert.equal(regressParkFactor(Math.log(2), 1, 1), Math.SQRT2)
assert.equal(regressParkFactor(Math.log(2), 1, 0), 1)
NODE
```

Expected: FAIL with `ERR_MODULE_NOT_FOUND`.

- [ ] **Step 2: Implement component park logic**

Use components `singles`, `doubles`, `triples`, `homeRuns`, `walks`, `strikeouts`:

```ts
export const PARK_COMPONENTS = ['singles','doubles','triples','homeRuns','walks','strikeouts'] as const
export function regressParkFactor(logRaw: number, samplingVariance: number, betweenVariance: number) {
  const reliability = betweenVariance > 0 ? betweenVariance / (betweenVariance + samplingVariance) : 0
  return Math.exp(logRaw * reliability)
}
export function adjustHomeAwayEvents(home: Counts, away: Counts, factors: Counts) {
  return Object.fromEntries(PARK_COMPONENTS.map(key => [
    key, (away[key] ?? 0) + (home[key] ?? 0) / (factors[key] ?? 1),
  ]))
}
```

For NPB raw factors, use pooled trailing-three-season home component rate divided by road component rate, with 0.5-event continuity correction and log sampling variance `1/homeEvents + 1/awayEvents`. Estimate between-park variance across teams after subtracting mean sampling variance. For MLB, read `index_1b`, `index_2b`, `index_3b`, `index_hr`, `index_bb`, `index_so`, divide by 100, take logs, and regress using `n_pa` plus the corresponding league event rate.

- [ ] **Step 3: Implement normalization and trailing aggregation**

`buildProfiles` must:

1. Group records by league/player/season and exclude `P`-only roles and zero-PA records.
2. Fit reliability over all supplied seasons, then normalize each season against same-league/season players with at least 150 PA. Use robust z and divide posterior SE by the same scale; empirical percentiles use mid-ranks from 1–100 without “better” flipping. Restrict `defensiveValue` references to the same primary position and the three `platoon*Gap` references to the same batting side; keep those position/bats pools in the emitted metadata.
3. For each player-season, select that season and up to two earlier seasons. Weight most recent to oldest `0.60/0.27/0.13`, renormalized over available seasons.
4. Pool normalized z with `Σwz`, SE with `sqrt(Σw²se²)`, and reliability with `Σwrel`. Pool raw rates by `Σw(value*n)/Σw(n)` and continuous values by `Σwvalue`; retain `Σwn` for diagnostics.
5. Pool distribution counts with recency weights, smooth with the recency-weighted league prior, and retain raw shares for display. Age, batting side, primary/secondary roles, and bio values come from the candidate season itself; PA/team-game and defensive workload are recency features.
6. Set `seasons` in ascending order and never read a season later than the profile's `season`.

- [ ] **Step 4: Re-run assertions and typecheck**

Re-run Step 1; expect PASS. Run `npx tsc -b`; expect PASS.

- [ ] **Step 5: Commit profiles and park utilities**

```bash
git add src/lib/comps/profiles.ts src/lib/comps/parks.ts
git commit -m "feat: build trailing park-neutral hitter profiles"
```

---

### Task 5: Eligibility, distance, and signed explanations

**Files:**
- Create: `src/lib/comps/distance.ts`

**Interfaces:**
- Consumes: Tasks 2–4 types/config/profiles.
- Produces: `positionCompatibility`, `compareProfiles`, `assessDistance`, `explainPair`.

- [ ] **Step 1: Write failing distance/gate/reconciliation assertions**

Construct two profiles with `makeProfile` as specified here: every scalar feature is `{ raw: 0, z: 0, se: 0, rel: 1, pct: 50, n: 500 }`, both distributions have `rawShares=shares=[0.4,0.4,0.2]`, `rel=1`, bats `L`, PA 500, roles `3B`, and identical age/bio. Then run:

```bash
node --experimental-strip-types --input-type=module <<'NODE'
import assert from 'node:assert/strict'
import { FEATURES, MODEL_CONFIG } from './src/lib/comps/config.ts'
import { compareProfiles, explainPair, positionCompatibility } from './src/lib/comps/distance.ts'
const makeProfile = (playerId) => ({
  league: playerId === 1 ? 'NPB' : 'MLB', playerId, season: 2025, teamId: 1, teams: [1], teamGames: 162,
  bats: 'L', age: 27, height: 180, weight: 90, pa: 500, seasons: [2025],
  roles: [{ position: '3B', innings: 1200, games: 140 }],
  values: Object.fromEntries(FEATURES.filter(f => f.kind !== 'position' && f.kind !== 'distribution').map(f => [f.key, { raw: 0, z: 0, se: 0, rel: 1, pct: 50, n: 500 }])),
  distributions: { sprayDistribution: { rawShares: [0.4,0.4,0.2], shares: [0.4,0.4,0.2], rel: 1 }, pitchMixDistribution: { rawShares: [0.4,0.4,0.2], shares: [0.4,0.4,0.2], rel: 1 } },
  parkCoverage: 'full',
})
const target = makeProfile(1), candidate = makeProfile(2)
const same = compareProfiles(target, candidate, MODEL_CONFIG)
assert(same.eligible)
assert(Math.abs(same.distance) < 1e-12)
assert(!compareProfiles(target, { ...candidate, bats: 'R' }, MODEL_CONFIG).eligible)
assert(!compareProfiles(target, { ...candidate, pa: 149 }, MODEL_CONFIG, { allowFallback: true }).eligible)
assert(compareProfiles(target, { ...candidate, pa: 200 }, MODEL_CONFIG, { allowFallback: true }).fallback)
assert(positionCompatibility(target.roles, candidate.roles).compatible)
const third = makeProfile(3)
third.values.whiff = { ...third.values.whiff, z: 2 }
const explanation = explainPair(target, candidate, [candidate, third], MODEL_CONFIG)
assert(Math.abs(explanation.typicalDistance + explanation.contributionSum - explanation.comparison.distance) < 1e-10)
assert.equal(explanation.rank, 1)
assert(explanation.comparison.features.some(f => f.key === 'positionMatch'))
assert.equal(compareProfiles(candidate, target, MODEL_CONFIG).distance, same.distance)
const outlier = makeProfile(4)
outlier.values.whiff = { ...outlier.values.whiff, z: 100 }
assert.equal(compareProfiles(target, outlier, MODEL_CONFIG).features.find(f => f.key === 'whiff').distance, 3)
const missingTracking = { ...candidate, values: { ...candidate.values } }
delete missingTracking.values.ev
assert(compareProfiles(target, missingTracking, MODEL_CONFIG).eligible)
assert(compareProfiles(target, missingTracking, MODEL_CONFIG).coverage < 1)
const missingCore = { ...candidate, values: { ...candidate.values } }
delete missingCore.values.woba
assert(!compareProfiles(target, missingCore, MODEL_CONFIG).eligible)
const { assessDistance } = await import('./src/lib/comps/distance.ts')
const testModel = { ...MODEL_CONFIG, version: 'test', generated: '', sources: {}, calibration: { nearestDistances: [], strong: 0.2, usable: 0.5, noComp: 1 } }
assert.equal(assessDistance(0.1, 1, testModel), 'Strong')
assert.equal(assessDistance(0.3, 1, testModel), 'Usable')
assert.equal(assessDistance(0.7, 1, testModel), 'Weak')
assert.equal(assessDistance(1.1, 1, testModel), 'No close comp')
assert.equal(assessDistance(0.1, 0.5, testModel), 'No close comp')
NODE
```

Expected: FAIL with `ERR_MODULE_NOT_FOUND`.

- [ ] **Step 2: Implement role and eligibility checks**

`positionCompatibility(targetRoles, candidateRoles)` implements the exact spec groups and returns `{ compatible, distance, usedSecondary }`. A role qualifies as secondary at `innings >= 0.20 * totalInnings` or `games >= 20`. Same primary is zero; another compatible role is `0.75`; DH-to-1B/LF/RF is `1.25`; secondary adds `0.25` to the best match. Catcher remains catcher-only.

`compareProfiles(target, candidate, config, options={})` accepts `{ allowFallback?: boolean; blockMultipliers?: Partial<Record<BlockKey,number>> }`. It returns explicit reasons in this order when applicable:

```text
Candidate has fewer than 150 PA.
Regular ranking requires 250 PA; enable the small-sample fallback.
Batting side does not match.
Defensive roles are not compatible.
Production has less than 60% common feature coverage.
Swing decisions and contact has less than 60% common feature coverage.
Power has less than 60% common feature coverage.
Total common block coverage is below 70%.
```

Regular ranking calls with `allowFallback:false`; manual explanation calls with `true`. A 150–249 PA manual result has `fallback:true`.

- [ ] **Step 3: Implement scalar/distribution distances and block aggregation**

For scalar features use the spec formula. For distribution feature `f`, use `min(3, jensenShannon(targetShares,candidateShares) / config.distributionScales[f])`. For position use `positionCompatibility().distance`. Missing values return `null`, never zero.

Within each block, feature weight is `def.weight * sqrt(target.rel * candidate.rel)`. Block reliability is the base-weighted mean of feature reliabilities. Effective block weight is `block.weight * blockReliability * (blockMultipliers[block.key] ?? 1)`. Compute feature global weights from those exact normalized block/feature weights so explanations and final distance use identical terms.

Set `blockCoverage = Σ available def.weight` within each block (the full block sums to one), store it for the three core blocks in `coreCoverage`, and set total `coverage = Σ block.weight * blockCoverage` across all nine blocks. Reliability and weight variations never increase these coverage values.

`assessDistance(distance, coverage, model)` returns `Strong`, `Usable`, `Weak`, or `No close comp` using the calibration thresholds and the 70% coverage rule.

- [ ] **Step 4: Implement typical-distance explanations and re-run assertions**

`explainPair(target, candidate, candidates, config)` evaluates the manual 150+ PA pool, computes a one-based unperturbed candidate-season rank, and calculates each feature's median raw distance `r(f)` across eligible candidates where available. For the selected pair's global weights `w(f)`:

```ts
const contribution = w * (d - typical)
const typicalDistance = contributions.reduce((sum, row) => sum + row.weight * row.typical, 0)
const contributionSum = contributions.reduce((sum, row) => sum + row.contribution, 0)
```

Return missing rows as `available:false` with `contribution:null`; they are excluded from both sums. Re-run Step 1; expect PASS. Run `npx tsc -b`; expect PASS.

- [ ] **Step 5: Commit distance/explanation**

```bash
git add src/lib/comps/distance.ts
git commit -m "feat: explain MLB comp distances by feature"
```

---

### Task 6: Ranking, weight sensitivity, and calibration

**Files:**
- Create: `src/lib/comps/rank.ts`
- Create: `src/lib/comps/model.ts`

**Interfaces:**
- Consumes: `compareProfiles` and `assessDistance` from Task 5.
- Produces: `rankProfiles`, `calibrateHistorical`, `seededBlockMultipliers`, `quantileSorted`.
- Produces: the spec's pure `model.ts` facade with `export * from './types.ts'`, `export * from './config.ts'`, `export * from './profiles.ts'`, `export * from './distance.ts'`, and `export * from './rank.ts'`.

- [ ] **Step 1: Write failing ranking/calibration assertions**

Reuse `makeProfile` from Task 5 exactly, create candidates with IDs 2, 3, 4 and seasons 2024/2025, and set `woba.z` to make the intended order explicit:

```bash
node --experimental-strip-types --input-type=module <<'NODE'
import assert from 'node:assert/strict'
import { FEATURES, MODEL_CONFIG } from './src/lib/comps/config.ts'
import { rankProfiles, calibrateHistorical, seededBlockMultipliers, quantileSorted } from './src/lib/comps/rank.ts'
import { compareProfiles } from './src/lib/comps/distance.ts'
const makeProfile = (playerId, season, z = 0) => ({
  league: playerId === 1 ? 'NPB' : 'MLB', playerId, season, teamId: 1, teams: [1], teamGames: 162,
  bats: 'L', age: 27, height: 180, weight: 90, pa: 500, seasons: [season],
  roles: [{ position: '3B', innings: 1200, games: 140 }],
  values: Object.fromEntries(FEATURES.filter(f => f.kind !== 'position' && f.kind !== 'distribution').map(f => [f.key, { raw: 0, z: f.key === 'woba' ? z : 0, se: 0, rel: 1, pct: 50, n: 500 }])),
  distributions: { sprayDistribution: { rawShares: [0.4,0.4,0.2], shares: [0.4,0.4,0.2], rel: 1 }, pitchMixDistribution: { rawShares: [0.4,0.4,0.2], shares: [0.4,0.4,0.2], rel: 1 } },
  parkCoverage: 'full',
})
const target = makeProfile(1, 2026)
const candidates = [makeProfile(2,2025,0.1), makeProfile(2,2024,0.2), makeProfile(3,2025,0.3), makeProfile(4,2025,0.4)]
const ranked = rankProfiles(target, candidates, MODEL_CONFIG, 10)
assert.equal(ranked.top.length, 3)
assert.equal(ranked.top[0].playerId, 2)
assert.equal(ranked.top[0].season, 2025)
assert.equal(ranked.top.filter(p => p.playerId === 2).length, 1)
assert.deepEqual(seededBlockMultipliers('same', MODEL_CONFIG), seededBlockMultipliers('same', MODEL_CONFIG))
assert.notDeepEqual(seededBlockMultipliers('same', MODEL_CONFIG), seededBlockMultipliers('other', MODEL_CONFIG))
assert.equal(quantileSorted([0,10], 0.25), 2.5)
const calibration = calibrateHistorical(candidates, MODEL_CONFIG, { minimumQueries: 2 })
assert(calibration.nearestDistances.length >= 2)
assert(calibration.strong <= calibration.usable && calibration.usable <= calibration.noComp)
assert(compareProfiles(target, candidates[0], MODEL_CONFIG).eligible)
NODE
```

Expected: FAIL with `ERR_MODULE_NOT_FOUND`.

- [ ] **Step 2: Implement deterministic variations and ranking**

Use a 32-bit FNV-1a hash of `NPB:{playerId}:{season}` to seed Mulberry32. Convert two uniform draws with Box–Muller and set each block multiplier to `exp(0.20 * normal)`. `rankProfiles(target,candidates,config,variations=200)` computes unperturbed ranks for every regular eligible candidate, then the requested number of variations. Store candidate-season ranks/distances, sort by median rank then median distance, and retain the first season per player in `top` (five maximum).

For each variation, independently collapse to the best season per player and increment the five selected players. Return `top5Stability = selections / variations` on the recommended player-season and an `all` array of `{ playerId, season, rank, distance }` using unperturbed distance.

- [ ] **Step 3: Implement historical calibration**

`calibrateHistorical(profiles, config, { minimumQueries = 30 } = {})` uses only 250+ PA profiles, excludes every candidate with the query's `playerId`, and records the nearest eligible unperturbed distance for each query with at least one eligible candidate. Before each query, clone the query profile and remove `ev`, `la`, `hardHit`, `barrel`, `batSpeed`, and `sprint` when its season is before 2026; leave candidate profiles unchanged. This reproduces the NPB-side tracking availability instead of validating an unrealistically rich MLB-to-MLB query. Sort distances and set:

```ts
const nearestDistances = distances.sort((a,b) => a-b)
return {
  nearestDistances,
  strong: quantileSorted(nearestDistances, 0.25),
  usable: quantileSorted(nearestDistances, 0.60),
  noComp: quantileSorted(nearestDistances, 0.90),
}
```

Throw if fewer than 30 historical nearest distances survive; a small synthetic test may pass `{ minimumQueries: 2 }` as the third argument, while production uses the default 30.

- [ ] **Step 4: Re-run assertions, verify the facade, and benchmark**

Re-run Step 1; expect PASS. Verify the public facade with `node --experimental-strip-types --input-type=module -e "import { buildProfiles, compareProfiles, rankProfiles } from './src/lib/comps/model.ts'; console.log(typeof buildProfiles, typeof compareProfiles, typeof rankProfiles)"`; expect `function function function`. Run a Node benchmark of 200 variations for one real target after Task 8 and record the worker-build time; do not reduce variations to make it faster.

- [ ] **Step 5: Commit ranking**

```bash
git add src/lib/comps/rank.ts src/lib/comps/model.ts
git commit -m "feat: rank and calibrate MLB comps"
```

---

### Task 7: NPB family PA, home/road inputs, and park factors

**Files:**
- Modify: `scripts/build-data.mjs:280,320-323`
- Modify: `src/lib/types.ts:79`
- Create: `scripts/npb-comp-inputs.mjs`

**Interfaces:**
- Produces: NPB `SeasonDetail.vs.FB|BR|OS.pa`.
- Produces: `buildNpbCompInputs(): Promise<{ splits: Map<string,PlayerHomeAway>; factors: Map<string,ComponentFactors> }>` for `npb-adapter.ts`.

- [ ] **Step 1: Write a failing real-data family-PA assertion**

```bash
node --input-type=module <<'NODE'
import assert from 'node:assert/strict'
import fs from 'node:fs'
const detail = JSON.parse(fs.readFileSync('public/data/p/2000051.json', 'utf8'))
assert(detail['2026'].vs.FB.pa > 0)
NODE
```

Expected: FAIL because `pa` is undefined.

- [ ] **Step 2: Add pitch-family PA and home/away scanning**

In `build-data.mjs`, add `pa: 0` to the `vg` accumulator and increment `vg.pa++` beside `a.pa++` when a PA ends. In `src/lib/types.ts`, change `PitchGroupLine` to include `pa: number`.

`npb-comp-inputs.mjs` groups regular-season `game_stats` rows by game. For each batting row it stores player/season/team/home-or-away counts for `PA`, singles (`H-2B-3B-HR`), `2B`, `3B`, `HR`, `BB`, and `SO`. For each game it adds both teams' component totals to the home team's `home` park totals and the away team's `away` park totals. Use only `REGULAR` game types and `TEAMS` IDs from `scripts/lib.mjs`.

Return keys `splits: {season}:{playerId}` and `factors: {season}:{teamId}`; compute factors with Task 4's trailing-three-season regression and apply each season only information from that season and earlier seasons.

- [ ] **Step 3: Rebuild NPB data and verify real inputs**

Run `npm run data:build` with a 10-minute timeout. Re-run Step 1; expect PASS. Then:

```bash
node --experimental-strip-types --input-type=module <<'NODE'
import assert from 'node:assert/strict'
import { buildNpbCompInputs } from './scripts/npb-comp-inputs.mjs'
const { splits, factors } = await buildNpbCompInputs()
const sato = splits.get('2026:2000051')
assert(sato.home.pa > 0 && sato.away.pa > 0)
assert.equal(sato.home.pa + sato.away.pa, 614)
const tigers = factors.get('2026:5')
for (const key of ['singles','doubles','triples','homeRuns','walks','strikeouts']) {
  assert(tigers[key] > 0.5 && tigers[key] < 2)
}
NODE
```

Expected: PASS and no duplicate game/team accumulation.

- [ ] **Step 4: Run existing checks**

Run `npm run lint && npm run build`; expect PASS.

- [ ] **Step 5: Commit NPB inputs**

```bash
git add scripts/build-data.mjs src/lib/types.ts scripts/npb-comp-inputs.mjs
git commit -m "feat: prepare NPB comp inputs"
```

---

### Task 8: League adapters and complete static data build

**Files:**
- Create: `src/lib/comps/npb-adapter.ts`
- Create: `src/lib/comps/mlb-adapter.ts`
- Create: `scripts/build-comps.mjs`
- Modify: `package.json:6-17`

**Interfaces:**
- Consumes: all previous tasks and cached NPB/MLB sources.
- Produces: `buildNpbSeasons`, `buildMlbSeasons`, and three production JSON files described in the spec.
- Produces: `MlbPlayerInfo extends PlayerInfo`, usable with existing `searchPlayers`.

- [ ] **Step 1: Write failing real-adapter assertions**

```bash
node --experimental-strip-types --input-type=module <<'NODE'
import assert from 'node:assert/strict'
import { buildNpbSeasons } from './src/lib/comps/npb-adapter.ts'
import { buildMlbSeasons } from './src/lib/comps/mlb-adapter.ts'
import { buildNpbCompInputs } from './scripts/npb-comp-inputs.mjs'
const npb = await buildNpbSeasons(await buildNpbCompInputs())
const sato = npb.find(p => p.playerId === 2000051 && p.season === 2026)
assert.equal(sato.pa, 614)
assert.equal(sato.bats, 'L')
assert(sato.values.chase.n > 0)
assert(sato.distributions.sprayDistribution.counts.reduce((a,b) => a+b, 0) > 0)
const mlb = await buildMlbSeasons()
const judge = mlb.find(p => p.playerId === 592450 && p.season === 2025)
assert.equal(judge.pa, 679)
assert.equal(judge.bats, 'R')
assert(judge.values.ev.value > 140 && judge.values.ev.value < 170)
assert(judge.values.fbRv100)
assert(judge.parkCoverage !== 'none')
NODE
```

Expected: FAIL with `ERR_MODULE_NOT_FOUND`.

- [ ] **Step 2: Implement NPB and MLB adapters**

For both leagues, park-adjust the six event components first, build a pseudo `SeasonFile`, and call the existing `buildLeague`, `batValues`, and `runValues` from `src/lib/stats.ts`. This preserves one fixed wOBA/wOBAcon/wSB implementation. Map `woba`, `wobacon`, `iso`, HR/PA, XBH/PA, discipline, platoon, running, age/role, and raw denominators into `HitterSeason.values`.

NPB specifics:

- Join `players.json`, `meta.json`, `s/{season}.json`, and `p/{playerId}.json`.
- Use `home + adjusted away` counts from Task 7 and preserve multi-team coverage. If a split is missing, retain unadjusted counts with `parkCoverage='partial'` and record the reason.
- Use `detail.vs` for three-family RV/100 and PA-weighted SLG, `detail.sb` for platoon lines, and `pl/ce/op` for spray counts.
- `defensiveValue = PAA / (chances/100)`, `defensiveWorkload = innings/(teamGames*9)`, and `sprint` uses NPB km/h with the 0.25 reliability ceiling.

MLB specifics:

- Join season hitting, four split sources, fielding, custom, pitch, schedule, park, and people by MLB ID/season. Combine multi-team records without double-counting `numTeams` aggregate rows; apply each team-specific home split to its own factor and label aggregate-only multi-team cases `partial`. Keep official aggregate-season PA authoritative and require home+away PA to reconcile with it before marking park coverage `full`. Count `teamGames` from completed regular-season schedule games only, never future scheduled games.
- Convert EV/bat speed from mph to km/h and sprint from ft/s to km/h (`* 1.09728`). Convert height to cm and weight to kg.
- Map pitch types `FF/SI/FC→FB`, `SL/CU/ST/SV/KN→BR`, and `CH/FS/FO/SC→OS`. Aggregate run value/pitches and PA-weighted SLG; use family pitches for pitch-mix counts.
- Compute MLB wOBA-style values through the same `buildLeague`/`batValues` calls as NPB, never through Savant xwOBA.
- `defensiveValue = OAA / (defensiveInnings/900)` when both exist; otherwise omit it. Parse Stats API innings as whole innings plus outs (`39.1 = 40 outs`), never as decimal innings.
- Emit one `MlbPlayerInfo` per hitter with `src:'official'`, `ph` omitted, and `s` tuples `[season,team,position,PA,0]`.

- [ ] **Step 3: Implement the complete build, fitted scales, and validation**

Add package script:

```json
"data:comps": "node --experimental-strip-types scripts/build-comps.mjs"
```

`build-comps.mjs` must:

1. Build all NPB/MLB seasons, call `buildProfiles([...npbSeasons, ...mlbSeasons])` once so shared tracking reliability groups can pool across leagues, then split the resulting profiles by `profile.league`. Group player identity by league as well as ID because NPB and MLB numeric IDs are unrelated.
2. Estimate each distribution scale from deterministic different-player MLB pairs: `scale = medianRawJSD / (2 / Math.sqrt(Math.PI))`, guarded by `1e-6`. Replace `MODEL_CONFIG.distributionScales` before calibration.
3. Run `calibrateHistorical` with the default minimum 30 queries.
4. Hash canonical config plus every raw input file with SHA-256 and set `version = overall-1-{first12hex}`.
5. Write model/NPB/MLB JSON and assert model versions match, profile ID-season pairs are unique, all z/se/raw values are finite, reliabilities are `[0,1]`, trailing seasons never exceed the profile season, no `P`-only profiles exist, and all block/feature weights pass Task 2 invariants.
6. Assert the Sato and Judge checks from Step 1 and print counts, thresholds, distribution scales, output byte sizes, and version.

- [ ] **Step 4: Run real adapter assertions and full build**

Re-run Step 1; expect PASS. Run `npm run data:comps` with a 20-minute timeout. Then:

```bash
node --input-type=module <<'NODE'
import assert from 'node:assert/strict'
import fs from 'node:fs'
const model = JSON.parse(fs.readFileSync('public/data/comps/model.json','utf8'))
const npb = JSON.parse(fs.readFileSync('public/data/comps/npb.json','utf8'))
const mlb = JSON.parse(fs.readFileSync('public/data/comps/mlb.json','utf8'))
assert(npb.profiles.some(p => p.playerId === 2000051 && p.season === 2026))
assert(mlb.profiles.some(p => p.playerId === 592450 && p.season === 2025 && p.pa === 679))
assert(model.calibration.nearestDistances.length >= 30)
assert(model.calibration.strong < model.calibration.usable)
assert(model.calibration.usable < model.calibration.noComp)
assert.equal(model.variations, 200)
console.log(model.version, npb.profiles.length, mlb.profiles.length, model.calibration)
NODE
```

Expected: PASS with real calibrated values and no non-finite output.

- [ ] **Step 5: Commit adapters/build only**

```bash
git add src/lib/comps/npb-adapter.ts src/lib/comps/mlb-adapter.ts scripts/build-comps.mjs
git commit -m "feat: build static MLB comp profiles"
```

Leave `package.json` unstaged.

---

### Task 9: Static loaders and background ranking

**Files:**
- Modify: `src/lib/data.ts:21`
- Create: `src/lib/comps/data.ts`
- Create: `src/lib/comps/rank.worker.ts`
- Create: `src/lib/comps/useRankings.ts`

**Interfaces:**
- Produces: `useCompModel()`, `useCompData()`, and `useRankings(target, candidates, model)`.
- Worker request: `{ target: HitterProfile; candidates: HitterProfile[]; model: CompModel }`.
- Worker response: `ReturnType<typeof rankProfiles>`.

- [ ] **Step 1: Write a failing loader contract check**

```bash
node --input-type=module <<'NODE'
import assert from 'node:assert/strict'
import fs from 'node:fs'
const data = fs.readFileSync('src/lib/data.ts','utf8')
assert.match(data, /export function useLoad/)
for (const path of ['src/lib/comps/data.ts','src/lib/comps/rank.worker.ts','src/lib/comps/useRankings.ts']) {
  assert(fs.existsSync(path), path)
}
NODE
```

Expected: FAIL on the missing export/files.

- [ ] **Step 2: Implement comp hooks and worker**

Change only `function useLoad` to `export function useLoad`; do not alter cache/error semantics.

`useCompModel` loads `comps/model.json`. `useCompData` loads model plus `comps/npb.json` and `comps/mlb.json` in parallel, combines errors in model/NPB/MLB order, and returns data only when all three match `model.version`.

Worker:

```ts
/// <reference lib="webworker" />
import { rankProfiles } from './rank.ts'
const scope = self as unknown as DedicatedWorkerGlobalScope
scope.onmessage = event => {
  try {
    const { target, candidates, model } = event.data
    scope.postMessage({ ok: true, result: rankProfiles(target, candidates, model, 200) })
  } catch (error) {
    scope.postMessage({ ok: false, error: error instanceof Error ? error.message : String(error) })
  }
}
```

`useRankings` creates one worker per target/model/candidate change, posts the request, ignores stale responses, terminates on cleanup, and returns `{ loading, error, result }`. Do not create a worker during render or before all inputs exist.

- [ ] **Step 3: Verify typecheck and lint**

Run `npx tsc -b && npx oxlint src/lib/comps src/lib/data.ts && npm run build`; expect PASS. No worker asset is required before an app entry imports the hook; Task 11 verifies the emitted worker after routing the comp page.

- [ ] **Step 4: Commit browser ranking infrastructure**

```bash
git add src/lib/data.ts src/lib/comps/data.ts src/lib/comps/rank.worker.ts src/lib/comps/useRankings.ts
git commit -m "feat: rank comps in a browser worker"
```

---

### Task 10: Signed contribution chart and MLB search

**Files:**
- Create: `src/components/CompChart.tsx`
- Create: `src/components/MlbPlayerSearch.tsx`

**Interfaces:**
- Produces: `ContributionChart({ explanation, targetName, candidateName })`.
- Produces: `MlbPlayerSearch({ players, teams, onPick, placeholder? })`.
- DOM contracts for browser verification: `data-testid="contribution-chart"`, `data-baseline`, `data-final`, `data-contribution-sum`, and `data-testid="mlb-search-input"`.

- [ ] **Step 1: Write failing presentation-contract assertions**

```bash
node --input-type=module <<'NODE'
import assert from 'node:assert/strict'
import fs from 'node:fs'
const chart = fs.readFileSync('src/components/CompChart.tsx','utf8')
assert.match(chart, /typicalDistance \+ contributionSum/)
assert.match(chart, /Closer than typical/)
assert.match(chart, /Farther than typical/)
assert.match(chart, /Not compared/)
assert.match(chart, /<table/)
const search = fs.readFileSync('src/components/MlbPlayerSearch.tsx','utf8')
assert.match(search, /role="combobox"/)
assert.match(search, /role="listbox"/)
assert.match(search, /aria-activedescendant/)
NODE
```

Expected: FAIL with `ENOENT`.

- [ ] **Step 2: Implement the diverging bar graph**

Render a summary equation with `data-testid="contribution-chart"`, `data-equation="typicalDistance + contributionSum = finalDistance"`, and the numeric data attributes. Sort available feature rows by absolute contribution, show 12 initially, and provide an “All features” button. Each row contains feature label, a zero-centered track, and signed value:

```tsx
const rows = explanation.comparison.features.filter(row => row.available && row.contribution !== null)
const max = Math.max(0.0001, ...rows.map(row => Math.abs(Number(row.contribution))))
const contribution = Number(row.contribution)
const width = Math.abs(contribution) / max * 50
const style = contribution < 0
  ? { left: `${50 - width}%`, width: `${width}%` }
  : { left: '50%', width: `${width}%` }
```

Negative bars use class `comp-contribution-closer`; positive bars use `comp-contribution-farther`. Include visible “Closer than typical” and “Farther than typical” labels, plus text signs so color is not the only indicator. Group rows by block and show raw target/candidate values and percentiles beside each bar.

Render all available and unavailable features in a `<table>` with columns Block, Feature, NPB, MLB, Weight, Typical distance, Distance, Contribution. Unavailable rows say `Not compared` and have no bar. Format raw values through the feature definition; distributions show all three shares.

- [ ] **Step 3: Implement accessible MLB autocomplete**

Reuse `searchPlayers`, `Avatar`, and the existing ARIA keyboard pattern. `MlbPlayerInfo` has the same `s` tuples as `PlayerInfo`, so no second ranking algorithm is needed. Display plain MLB team abbreviations from the dataset, position, and season range; do not pass MLB team IDs into NPB `TeamMark`. Support ArrowUp/ArrowDown, Enter, Escape, mouse selection, and a no-results message.

- [ ] **Step 4: Re-run assertions and checks**

Re-run Step 1; expect PASS. Run `npx tsc -b && npx oxlint src/components/CompChart.tsx src/components/MlbPlayerSearch.tsx`; expect PASS.

- [ ] **Step 5: Commit comp components**

```bash
git add src/components/CompChart.tsx src/components/MlbPlayerSearch.tsx
git commit -m "feat: visualize comp feature contributions"
```

---

### Task 11: Automatic and manual comp workflow

**Files:**
- Create: `src/pages/Comps.tsx`
- Modify: `src/App.tsx:6-11,29-34,49-56,60-65`
- Modify: `src/pages/Player.tsx:94-100`
- Modify: `src/index.css` (append comp sections before responsive rules and add responsive rules)

**Interfaces:**
- Consumes: every comp data/ranking/UI interface from Tasks 2–10.
- Produces: `/comps?npb={id}&season={year}&mlb={id}&mlbSeason={year}`.

- [ ] **Step 1: Write failing route/workflow assertions**

```bash
node --input-type=module <<'NODE'
import assert from 'node:assert/strict'
import fs from 'node:fs'
const app = fs.readFileSync('src/App.tsx','utf8')
assert.match(app, /path="\/comps"/)
assert.match(app, /path="\/comps\/methodology"/)
const page = fs.readFileSync('src/pages/Comps.tsx','utf8')
for (const contract of ['useRankings','explainPair','Check a specific MLB hitter','Best MLB comp','No close comp','data-testid="comp-results"','data-testid="comp-stability"']) {
  assert(page.includes(contract), contract)
}
const player = fs.readFileSync('src/pages/Player.tsx','utf8')
assert.match(player, /Find MLB comp/)
NODE
```

Expected: FAIL because routes/page/action are absent.

- [ ] **Step 2: Implement target selection and automatic results**

Read/write `npb`, `season`, `mlb`, and `mlbSeason` with `useSearchParams`. Use existing `PlayerSearch` for NPB, restrict targets to non-pitcher hitting profiles, and default to the latest target season. Do not fabricate a default target on the empty page.

Call `useRankings` only for a valid target. Show the best result and four alternates from `result.top`, unique by player ID. Use `assessDistance` for Strong/Usable/Weak and show **No close comp** above `model.calibration.noComp` or below coverage. In that state label cards “Partial-profile illustration.” Show numeric distance, empirical reference percentile with “lower is closer,” coverage, seasons used, small-sample notices, and `top5Stability` as “top five in N of 200 model-weight variations.”

Add stable browser contracts: `comp-results`, `comp-best`, `comp-stability`, and `comp-alternate-0` through `comp-alternate-3`.

- [ ] **Step 3: Implement manual pair inspection and explanation**

Default the selected MLB pair to the best result when no `mlb` parameter is present. Clicking an alternate sets both MLB parameters. `MlbPlayerSearch` selects any hitter and its latest 150+ PA season; a season select permits all 150+ seasons.

Call `explainPair` with the full manual pool and show unperturbed rank among 150+ PA eligible player-seasons. Label that pool explicitly so it is not confused with the 250+ recommended ranking. Ineligible manual choices display `comparison.reasons` and no score/chart. A 150–249 PA choice displays a fallback notice. A reset button removes both MLB parameters.

Render strongest blocks (three lowest block distances), disagreements (two highest), `ContributionChart`, and the all-feature table. Include a visible methodology link and model version.

- [ ] **Step 4: Add routes, player action, and responsive styling**

Register both routes and a main-nav `MLB comps` link. On hitter player pages add:

```tsx
<Link className="btn" to={`/comps?npb=${pid}&season=${seasonNo}`}>Find MLB comp</Link>
```

Add CSS for cards, distance/assessment labels, zero-centered tracks, left/right bars, equation, notices, and all-feature table. At 1000px stack result columns; at 620px stack selector rows and allow only the table container to scroll horizontally. Use existing theme variables and retain reduced-motion behavior.

Re-run Step 1; expect PASS. Run `npm run lint && npm run build`; expect PASS. Verify the routed worker emitted with `node --input-type=module -e "import assert from 'node:assert/strict'; import fs from 'node:fs'; assert(fs.readdirSync('dist/assets').some(f => /worker.*\\.js$/.test(f)))"`.

- [ ] **Step 5: Commit the workflow**

```bash
git add src/pages/Comps.tsx src/App.tsx src/pages/Player.tsx src/index.css
git commit -m "feat: add automatic and manual MLB comps"
```

---

### Task 12: Methodology, deployment, and project documentation

**Files:**
- Create: `src/pages/CompMethod.tsx`
- Modify: `src/App.tsx:60-65`
- Modify: `package.json:6-17`
- Modify: `.github/workflows/deploy.yml:31-41`
- Modify: `README.md:10-28,36-49`

**Interfaces:**
- Produces: `/comps/methodology`, full `npm run data`, and deployment-time comp generation.

- [ ] **Step 1: Write failing documentation-contract assertions**

```bash
node --input-type=module <<'NODE'
import assert from 'node:assert/strict'
import fs from 'node:fs'
const method = fs.readFileSync('src/pages/CompMethod.tsx','utf8')
for (const text of ['Profile similarity, not a projection','0.93','200 model-weight variations','Game-block bootstrap','Zone maps','PAA','MaxSprint','Baseball Savant','Jensen–Shannon','Closer than typical']) {
  assert(method.includes(text), text)
}
const workflow = fs.readFileSync('.github/workflows/deploy.yml','utf8')
assert.match(workflow, /\.cache\/mlb/)
assert.match(workflow, /npm run data:comps/)
const pkg = JSON.parse(fs.readFileSync('package.json','utf8'))
assert(pkg.scripts.data.includes('data:mlb'))
assert(pkg.scripts.data.endsWith('data:comps'))
NODE
```

Expected: FAIL because the page/workflow/full command are absent.

- [ ] **Step 2: Implement the methodology page**

Load only `useCompModel`, not the large profile files. Render the generated version/source timestamps, candidate thresholds, and tables from `model.blocks`/`model.features` so displayed weights cannot drift from code. Show original weight and `originalWeight/0.93` effective weight.

Write sections with these exact headings:

```text
Profile similarity, not a projection
Data and candidate pool
Park adjustment, shrinkage, and normalization
Feature blocks and weights
Distance and missing data
Calibration and no-close-comp decisions
Why the bars have signs
Stability and limitations
```

Explain the exact scalar formula, pairwise availability, trailing weights, calibration quantiles, `typicalDistance + contributions = finalDistance`, and 200 `Normal(0,0.20²)` log-weight variations. State that zone maps and game-block bootstrap are not included. Link the NPB repository, `https://statsapi.mlb.com/`, and the three Baseball Savant leaderboards used. Include fixed-zone, tracking, PAA/OAA, MaxSprint/sustained-speed, coarse-family, park, defense, historical-bio, and non-projection limitations.

- [ ] **Step 3: Wire full data/deployment commands and attribution**

Set package scripts to:

```json
"data:mlb": "node scripts/fetch-mlb.mjs",
"data:comps": "node --experimental-strip-types scripts/build-comps.mjs",
"data": "npm run data:fetch && npm run data:names && npm run data:build && npm run data:mlb && npm run data:comps"
```

Change the Actions cache path to:

```yaml
path: |
  .cache/raw
  .cache/mlb
```

After `npm run data:build`, run `npm run data:mlb` then `npm run data:comps`. Update README's command table and architecture/source lists, including the new family-PA field and static comp JSON. Add footer text: “MLB comp data comes from the MLB Stats API and Baseball Savant. This project is not affiliated with MLB.” Link “How MLB comps work” to `/comps/methodology`.

- [ ] **Step 4: Re-run assertions and standard checks**

Re-run Step 1; expect PASS. Run `npm run lint && npm run build`; expect PASS. Run `git diff --check`; expect no whitespace errors.

- [ ] **Step 5: Commit clean documentation/deployment files**

```bash
git add src/pages/CompMethod.tsx src/App.tsx .github/workflows/deploy.yml README.md
git commit -m "docs: explain and deploy MLB comps"
```

Leave `package.json` unstaged.

---

### Task 13: Full verification and browser acceptance

**Files:**
- Modify only files required to fix verified failures in Tasks 1–12.
- Verification artifacts: `.cache/comps-desktop.png` and `.cache/comps-mobile.png` only; do not commit them.

**Interfaces:**
- Verifies the production deliverable, not just imports.

- [ ] **Step 1: Re-run model and full data checks**

Run every inline assertion from Tasks 2, 3, 4, 5, 6, 7, and 8. Run `npm run data:build`, `npm run data:mlb`, and `npm run data:comps` with their full timeouts. Confirm the final comp version and real Sato/Judge records. Do not replace the full build with a sampled season.

- [ ] **Step 2: Run lint/build and start the production preview**

Run `npm run lint && npm run build`. Start `npm run preview -- --host 127.0.0.1 --port 4173` in the background. Confirm these return HTTP 200 and non-empty bodies:

```bash
curl -fsS http://127.0.0.1:4173/comps?npb=2000051\&season=2026 -o /dev/null
curl -fsS http://127.0.0.1:4173/data/comps/model.json -o /dev/null
curl -fsS http://127.0.0.1:4173/data/comps/npb.json -o /dev/null
curl -fsS http://127.0.0.1:4173/data/comps/mlb.json -o /dev/null
```

- [ ] **Step 3: Exercise the real automatic/manual workflow in Chrome**

Start Chrome headless with remote debugging and a cache-only profile:

```bash
'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' \
  --headless=new --remote-debugging-port=9222 \
  --user-data-dir=.cache/chrome-comps --no-first-run about:blank
```

Use Node's built-in WebSocket and these CDP helpers; no automation package is needed:

```js
import assert from 'node:assert/strict'
import fs from 'node:fs'
const target = await fetch('http://127.0.0.1:9222/json/new?about:blank', { method: 'PUT' }).then(r => r.json())
const ws = new WebSocket(target.webSocketDebuggerUrl)
await new Promise(resolve => ws.addEventListener('open', resolve, { once: true }))
let id = 0
const pending = new Map()
ws.addEventListener('message', event => {
  const message = JSON.parse(event.data)
  if (message.id && pending.has(message.id)) {
    const { resolve, reject } = pending.get(message.id)
    pending.delete(message.id)
    message.error ? reject(message.error) : resolve(message.result)
  }
})
const cdp = (method, params = {}) => new Promise((resolve, reject) => {
  const next = ++id
  pending.set(next, { resolve, reject })
  ws.send(JSON.stringify({ id: next, method, params }))
})
const evaluate = async expression => {
  const result = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails))
  return result.result.value
}
const waitFor = async (expression, timeout = 120000) => {
  const start = Date.now()
  while (Date.now() - start < timeout) {
    if (await evaluate(expression)) return
    await new Promise(resolve => setTimeout(resolve, 250))
  }
  throw new Error(`Timed out: ${expression}`)
}
```

After `Page.enable` and `Runtime.enable`, navigate to `http://127.0.0.1:4173/comps?npb=2000051&season=2026`. Wait for `document.querySelector('[data-testid="comp-stability"]')`. Assert five distinct player names across best/alternates, numeric distances, and the text `200 model-weight variations`.

Click `comp-alternate-1`; assert both `mlb` and `mlbSeason` enter the URL, the selected card changes, and `contribution-chart` reconciles:

```js
const equation = await evaluate(`(() => {
  const el = document.querySelector('[data-testid="contribution-chart"]')
  return {
    baseline: Number(el.dataset.baseline),
    sum: Number(el.dataset.contributionSum),
    final: Number(el.dataset.final),
    bars: el.querySelectorAll('[data-feature-key]').length,
  }
})()`)
assert(Math.abs(equation.baseline + equation.sum - equation.final) < 1e-8)
assert(equation.bars > 0)
```

Use the MLB search input to select the third alternate by visible name. Set the native input setter and dispatch `input`, wait for `[role="option"]`, dispatch `mousedown`, and assert the MLB ID changes. Reload and assert the same pair is restored. Navigate to `/comps/methodology` and assert the `Profile similarity, not a projection` heading and model version are visible.

- [ ] **Step 4: Verify real edge states, responsive layout, and existing routes**

Check `/comps?npb=2000051&season=2026&mlb=592450&mlbSeason=2025` shows `Batting side does not match` (Sato is L, Judge is R) and no contribution chart. Check `/comps?npb=1800066&season=2026` shows Ryuhei Obata's small-sample warning.

Find a real distance-based no-comp target rather than forcing one:

```bash
node --experimental-strip-types --input-type=module <<'NODE'
import fs from 'node:fs'
import { compareProfiles } from './src/lib/comps/distance.ts'
const model = JSON.parse(fs.readFileSync('public/data/comps/model.json','utf8'))
const npb = JSON.parse(fs.readFileSync('public/data/comps/npb.json','utf8'))
const mlb = JSON.parse(fs.readFileSync('public/data/comps/mlb.json','utf8'))
const targets = npb.profiles.filter(p => p.pa >= 150).sort((a,b) => b.season-a.season || a.playerId-b.playerId)
let found = 'NONE'
for (const target of targets) {
  let best = Infinity
  for (const candidate of mlb.profiles) {
    const comparison = compareProfiles(target, candidate, model)
    if (comparison.eligible && comparison.distance < best) best = comparison.distance
  }
  if (Number.isFinite(best) && best > model.calibration.noComp) { found = String(target.playerId); break }
}
console.log(found)
NODE
```

If an ID is printed, open its latest NPB season in `/comps` and assert `No close comp` and `Partial-profile illustration`. If `NONE` is printed, record that the real pool has no distance-based abstention and rely on the synthetic threshold assertion in Task 5; do not manufacture a UI result or claim that real no-comp state was seen.

Call `await cdp('Network.enable')`, then `Network.setBlockedURLs` with `["*data/comps/*"]`, reload `/comps`, assert `role="alert"` and the failed-data message, and unblock. Use `Emulation.setDeviceMetricsOverride` at `375x812`; assert `document.documentElement.scrollWidth <= window.innerWidth + 1`. Toggle dark mode and assert `document.documentElement.dataset.theme === 'dark'`. Capture and inspect both screenshots:

```js
for (const name of ['desktop','mobile']) {
  const shot = await cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  fs.writeFileSync(`.cache/comps-${name}.png`, Buffer.from(shot.data, 'base64'))
}
```

Check Home, `/player/2000051?season=2026`, `/leaders`, and `/compare` render their existing headings. Keyboard-test NPB and MLB search ArrowDown/Enter/Escape and the All features button.

- [ ] **Step 5: Final consistency review and commit any verified fixes**

Re-read generated methodology text against `model.json` and the spec; fix any stale claims, weights, comments, or docstrings. Run `git diff --check`, `npm run lint`, and `npm run build` again. Review `git status --short` and `git diff --stat` to ensure no generated data, cache files, or unrelated user changes were committed.

If fixes were needed, stage only the verified clean files and commit:

```bash
git commit -m "fix: validate MLB comp workflow"
```

Do not stage `package.json`; report its comp script edits separately from the pre-existing changes.
