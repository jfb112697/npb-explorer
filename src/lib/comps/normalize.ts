import { FEATURES } from './config.ts'
import type {
  FeatureDef,
  FeatureKey,
  HitterSeason,
  LeagueId,
  RawDistribution,
  RawValue,
} from './types.ts'

export interface RatePrior {
  kind: 'rate'
  p0: number
  seasonP0: Record<number, number>
  kappa: number
  betweenVariance: number
}

export interface ContinuousPrior {
  kind: 'continuous'
  mean: number
  kappa: number
  betweenVariance: number
  reliability: number
  typicalN: number
}

export interface DirectPrior {
  kind: 'direct'
  rel: number
}

export interface DistributionPrior {
  kind: 'distribution'
  kappa: number
  prior: number[]
  seasonPriors: Record<number, number[]>
}

export type FeaturePrior = RatePrior | ContinuousPrior | DirectPrior | DistributionPrior
export type FittedReliability = Record<LeagueId, Partial<Record<FeatureKey, FeaturePrior>>>

type Observation = RawValue & { season: number }
type Pair = { left: RawValue; right: RawValue; weight: number; harmonicN: number }
type ReliabilityEstimate = { reliability: number; typicalN: number; kappa: number }

const LEAGUES: LeagueId[] = ['NPB', 'MLB']
const MIN_PAIRS = 30

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))

export function quantile(values: number[], probability: number) {
  if (values.length === 0) return Number.NaN
  const sorted = [...values].sort((a, b) => a - b)
  const position = (sorted.length - 1) * probability
  const lower = Math.floor(position)
  const upper = Math.ceil(position)
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower)
}

export const median = (values: number[]) => quantile(values, 0.5)

export function robustScale(values: number[]) {
  if (values.length === 0) return 1
  const center = median(values)
  const madScale = 1.4826 * median(values.map(value => Math.abs(value - center)))
  if (madScale > 0) return madScale
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length
  const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length
  return variance > 0 ? Math.sqrt(variance) : 1
}

export function betaPosterior(raw: RawValue, prior: { p0: number; kappa: number }) {
  const x = raw.x ?? raw.value * raw.n
  const alpha = x + prior.kappa * prior.p0
  const beta = raw.n - x + prior.kappa * (1 - prior.p0)
  const total = alpha + beta
  return {
    value: alpha / total,
    se: Math.sqrt((alpha * beta) / (total * total * (total + 1))),
    rel: clamp(raw.n / (raw.n + prior.kappa), 0, 1),
  }
}

export const continuousKappa = (reliability: number, typicalN: number) =>
  typicalN * (1 - reliability) / reliability

export function normalPosterior(raw: RawValue, prior: { mean: number; kappa: number; betweenVariance: number }) {
  const rel = clamp(raw.n / (raw.n + prior.kappa), 0, 1)
  return {
    value: prior.mean + rel * (raw.value - prior.mean),
    se: Math.sqrt(Math.max(0, (1 - rel) * prior.betweenVariance)),
    rel,
  }
}

function normalizedShares(values: number[]) {
  const clean = values.map(value => Number.isFinite(value) && value > 0 ? value : 0)
  const total = clean.reduce((sum, value) => sum + value, 0)
  if (total > 0) return clean.map(value => value / total)
  return clean.length > 0 ? clean.map(() => 1 / clean.length) : []
}

export function smoothDistribution(raw: RawDistribution, prior: { prior: number[]; kappa: number }) {
  const priorShares = normalizedShares(prior.prior)
  const n = raw.counts.reduce((sum, count) => sum + count, 0)
  const smoothed = raw.counts.map((count, index) => count + prior.kappa * (priorShares[index] ?? 0))
  return {
    shares: normalizedShares(smoothed),
    rel: clamp(n / (n + prior.kappa), 0, 1),
  }
}

export function jensenShannon(p: number[], q: number[]) {
  const entropy = (a: number[], b: number[]) => a.reduce((sum, x, i) => {
    const m = (x + b[i]) / 2
    return sum + (x > 0 ? x * Math.log2(x / m) : 0) + (b[i] > 0 ? b[i] * Math.log2(b[i] / m) : 0)
  }, 0) / 2
  return Math.sqrt(Math.max(0, entropy(p, q)))
}

function observations(seasons: HitterSeason[], league: LeagueId, key: FeatureKey) {
  return seasons.flatMap(season => {
    const raw = season.values[key]
    return season.league === league && raw && raw.n > 0 && Number.isFinite(raw.value)
      ? [{ ...raw, season: season.season }]
      : []
  })
}

function weightedMeanVariance(values: Observation[]) {
  const weight = values.reduce((sum, value) => sum + value.n, 0)
  if (weight <= 0) return null
  const mean = values.reduce((sum, value) => sum + value.n * value.value, 0) / weight
  const variance = values.reduce((sum, value) => sum + value.n * (value.value - mean) ** 2, 0) / weight
  return { mean, variance }
}

function fitRate(values: Observation[]): RatePrior | null {
  const moments = weightedMeanVariance(values)
  if (!moments) return null
  const weight = values.reduce((sum, value) => sum + value.n, 0)
  const samplingVariance = values.reduce(
    (sum, value) => sum + Math.max(0, value.value * (1 - value.value)),
    0,
  ) / weight
  const betweenVariance = moments.variance - samplingVariance
  const seasonP0: Record<number, number> = {}
  for (const season of new Set(values.map(value => value.season))) {
    const seasonMoments = weightedMeanVariance(values.filter(value => value.season === season))
    if (seasonMoments) seasonP0[season] = seasonMoments.mean
  }
  return {
    kind: 'rate',
    p0: moments.mean,
    seasonP0,
    kappa: moments.mean * (1 - moments.mean) / Math.max(betweenVariance, 1e-8),
    betweenVariance: Math.max(0, betweenVariance),
  }
}

function adjacentPairs(seasons: HitterSeason[], league: LeagueId, key: FeatureKey) {
  const pairs: Pair[] = []
  const byPlayer = new Map<number, HitterSeason[]>()
  for (const season of seasons) {
    if (season.league !== league || !season.values[key]) continue
    const player = byPlayer.get(season.playerId) ?? []
    player.push(season)
    byPlayer.set(season.playerId, player)
  }
  for (const playerSeasons of byPlayer.values()) {
    playerSeasons.sort((a, b) => a.season - b.season)
    for (let index = 1; index < playerSeasons.length; index++) {
      const left = playerSeasons[index - 1].values[key]
      const right = playerSeasons[index].values[key]
      if (!left || !right || playerSeasons[index].season !== playerSeasons[index - 1].season + 1) continue
      if (left.n <= 0 || right.n <= 0 || !Number.isFinite(left.value) || !Number.isFinite(right.value)) continue
      const harmonicN = 2 * left.n * right.n / (left.n + right.n)
      pairs.push({ left, right, weight: harmonicN, harmonicN })
    }
  }
  return pairs
}

function weightedMedian(values: number[], weights: number[]) {
  const order = values.map((value, index) => ({ value, weight: weights[index] }))
    .sort((a, b) => a.value - b.value)
  const total = order.reduce((sum, item) => sum + item.weight, 0)
  let cumulative = 0
  for (const item of order) {
    cumulative += item.weight
    if (cumulative >= total / 2) return item.value
  }
  return Number.NaN
}

function fitContinuousReliability(pairs: Pair[]): ReliabilityEstimate | null {
  if (pairs.length < MIN_PAIRS) return null
  const totalWeight = pairs.reduce((sum, pair) => sum + pair.weight, 0)
  if (totalWeight <= 0) return null
  const leftMean = pairs.reduce((sum, pair) => sum + pair.weight * pair.left.value, 0) / totalWeight
  const rightMean = pairs.reduce((sum, pair) => sum + pair.weight * pair.right.value, 0) / totalWeight
  let covariance = 0
  let leftVariance = 0
  let rightVariance = 0
  for (const pair of pairs) {
    const leftDelta = pair.left.value - leftMean
    const rightDelta = pair.right.value - rightMean
    covariance += pair.weight * leftDelta * rightDelta
    leftVariance += pair.weight * leftDelta ** 2
    rightVariance += pair.weight * rightDelta ** 2
  }
  if (leftVariance <= 0 || rightVariance <= 0) return null
  const correlation = covariance / Math.sqrt(leftVariance * rightVariance)
  if (!Number.isFinite(correlation)) return null
  const reliability = clamp(correlation, 0.05, 0.95)
  const typicalN = weightedMedian(pairs.map(pair => pair.harmonicN), pairs.map(pair => pair.weight))
  return { reliability, typicalN, kappa: continuousKappa(reliability, typicalN) }
}

function distributionRows(seasons: HitterSeason[], league: LeagueId, key: FeatureKey) {
  return seasons.flatMap(season => {
    const raw = season.distributions[key]
    if (season.league !== league || !raw || raw.counts.length === 0) return []
    const n = raw.counts.reduce((sum, count) => sum + count, 0)
    return n > 0 ? [{ counts: raw.counts, n, season: season.season }] : []
  })
}

function categoryVariance(rows: { counts: number[]; n: number }[], category: number) {
  const values = rows.flatMap(row => {
    const value = (row.counts[category] ?? 0) / row.n
    return Number.isFinite(value) ? [{ value, n: row.n, season: 0 }] : []
  })
  const moments = weightedMeanVariance(values)
  if (!moments) return null
  const weight = values.reduce((sum, value) => sum + value.n, 0)
  const samplingVariance = values.reduce(
    (sum, value) => sum + Math.max(0, value.value * (1 - value.value)),
    0,
  ) / weight
  return { p0: moments.mean, betweenVariance: moments.variance - samplingVariance }
}

function fitDistribution(rows: { counts: number[]; n: number; season: number }[]): DistributionPrior | null {
  if (rows.length === 0) return null
  const categories = Math.max(...rows.map(row => row.counts.length))
  const totals = Array.from({ length: categories }, (_, category) =>
    rows.reduce((sum, row) => sum + (row.counts[category] ?? 0), 0),
  )
  const prior = normalizedShares(totals)
  const concentrations = Array.from({ length: categories }, (_, category) => {
    const fit = categoryVariance(rows, category)
    if (!fit || fit.p0 <= 0 || fit.p0 >= 1) return null
    return Math.max(1e-8, fit.p0 * (1 - fit.p0) / Math.max(fit.betweenVariance, 1e-8) - 1)
  }).filter((value): value is number => value !== null && Number.isFinite(value))
  if (concentrations.length === 0) return null
  const kappa = concentrations.reduce((sum, value) => sum + value, 0) / concentrations.length
  const seasonPriors: Record<number, number[]> = {}
  for (const season of new Set(rows.map(row => row.season))) {
    const seasonRows = rows.filter(row => row.season === season)
    seasonPriors[season] = normalizedShares(Array.from({ length: categories }, (_, category) =>
      seasonRows.reduce((sum, row) => sum + (row.counts[category] ?? 0), 0),
    ))
  }
  return { kind: 'distribution', kappa, prior, seasonPriors }
}

export function fitReliability(seasons: HitterSeason[]): FittedReliability {
  const fitted: FittedReliability = { NPB: {}, MLB: {} }
  const pairs = new Map<string, Pair[]>()
  const continuous = FEATURES.filter(feature => feature.kind === 'continuous')
  for (const feature of continuous) {
    for (const league of LEAGUES) {
      pairs.set(`${league}:${feature.key}`, adjacentPairs(seasons, league, feature.key))
    }
  }
  const pooledGroups = new Map<string, ReliabilityEstimate | null>()
  const pooledReliability = (feature: FeatureDef) => {
    if (!feature.reliabilityGroup) return null
    if (!pooledGroups.has(feature.reliabilityGroup)) {
      const group = continuous.filter(item => item.reliabilityGroup === feature.reliabilityGroup)
      const groupPairs = group.flatMap(item => LEAGUES.flatMap(league => pairs.get(`${league}:${item.key}`) ?? []))
      pooledGroups.set(feature.reliabilityGroup, fitContinuousReliability(groupPairs))
    }
    return pooledGroups.get(feature.reliabilityGroup) ?? null
  }

  for (const feature of FEATURES) {
    for (const league of LEAGUES) {
      if (feature.kind === 'rate') {
        const prior = fitRate(observations(seasons, league, feature.key))
        if (prior) fitted[league][feature.key] = prior
      } else if (feature.kind === 'continuous') {
        const values = observations(seasons, league, feature.key)
        const moments = weightedMeanVariance(values)
        const featurePairs = pairs.get(`${league}:${feature.key}`) ?? []
        const estimate = featurePairs.length >= MIN_PAIRS
          ? fitContinuousReliability(featurePairs)
          : pooledReliability(feature)
        if (moments && estimate) {
          fitted[league][feature.key] = {
            kind: 'continuous',
            mean: moments.mean,
            betweenVariance: Math.max(0, moments.variance),
            ...estimate,
          }
        }
      } else if (feature.kind === 'direct') {
        fitted[league][feature.key] = {
          kind: 'direct',
          rel: clamp(feature.reliabilityCeiling ?? 1, 0, 1),
        }
      } else if (feature.kind === 'distribution') {
        const prior = fitDistribution(distributionRows(seasons, league, feature.key))
        if (prior) fitted[league][feature.key] = prior
      }
    }
  }
  return fitted
}
