import { FEATURES } from './config.ts'
import {
  betaPosterior,
  fitReliability,
  median,
  normalPosterior,
  robustScale,
  smoothDistribution,
} from './normalize.ts'
import type { DistributionPrior, FeaturePrior, FittedReliability } from './normalize.ts'
import type {
  Bats,
  FeatureDef,
  FeatureKey,
  HitterProfile,
  HitterSeason,
  NormalizedFeature,
  ProfileDistribution,
  RawValue,
} from './types.ts'

const MIN_REFERENCE_PA = 150
const RECENCY_WEIGHTS = [0.60, 0.27, 0.13]
const PLATOON_GAPS = new Set<FeatureKey>(['platoonOpsGap', 'platoonKGap', 'platoonBbGap'])
const CANDIDATE_SEASON_FEATURES = new Set<FeatureKey>(['age', 'height', 'weight'])

type Posterior = { value: number; se: number; rel: number }
type PosteriorMap = Partial<Record<FeatureKey, Posterior>>

export interface ReferencePoolMetadata {
  size: number
  median: number
  scale: number
  position?: string
  bats?: Bats
}

export interface ProfileMetadata {
  referencePools: Partial<Record<FeatureKey, ReferencePoolMetadata>>
}

export type ProfileWithMetadata = HitterProfile & { metadata: ProfileMetadata }

type NormalizedSeason = {
  source: HitterSeason
  values: Partial<Record<FeatureKey, NormalizedFeature>>
  distributions: Partial<Record<FeatureKey, ProfileDistribution>>
  referencePools: ProfileMetadata['referencePools']
}

type WeightedSeason = { season: NormalizedSeason; weight: number }

type ReferencePool = {
  values: number[]
  median: number
  scale: number
  position?: string
  bats?: Bats
}

function primaryPosition(season: HitterSeason) {
  return [...season.roles].sort((a, b) => b.innings - a.innings || b.games - a.games)[0]?.position ?? null
}

function posterior(raw: RawValue, prior: FeaturePrior | undefined, season: number): Posterior | null {
  if (!prior || prior.kind === 'distribution' || raw.n <= 0 || !Number.isFinite(raw.value)) return null
  if (prior.kind === 'rate') return betaPosterior(raw, { ...prior, p0: prior.seasonP0[season] ?? prior.p0 })
  if (prior.kind === 'continuous') return normalPosterior(raw, prior)
  return { value: raw.value, se: 0, rel: prior.rel }
}

function midrankPercentile(values: number[], value: number) {
  let less = 0
  let equal = 0
  for (const reference of values) {
    if (reference < value) less++
    if (reference === value) equal++
  }
  return 100 * (less + equal / 2) / values.length
}

function normalizedShares(values: number[]) {
  const clean = values.map(value => Number.isFinite(value) && value > 0 ? value : 0)
  const total = clean.reduce((sum, value) => sum + value, 0)
  if (total > 0) return clean.map(value => value / total)
  return clean.length > 0 ? clean.map(() => 1 / clean.length) : []
}

function poolValues(rows: WeightedSeason[], feature: FeatureDef): NormalizedFeature | undefined {
  const available = rows.flatMap(row => {
    const value = row.season.values[feature.key]
    return value ? [{ value, weight: row.weight }] : []
  })
  if (available.length === 0) return undefined
  const totalWeight = available.reduce((sum, row) => sum + row.weight, 0)
  const weighted = available.map(row => ({ ...row, weight: row.weight / totalWeight }))
  const denominator = feature.kind === 'rate'
    ? weighted.reduce((sum, row) => sum + row.weight * row.value.n, 0)
    : 0
  if (feature.kind === 'rate' && denominator <= 0) return undefined
  const raw = feature.kind === 'rate'
    ? weighted.reduce((sum, row) => sum + row.weight * row.value.raw * row.value.n, 0) / denominator
    : weighted.reduce((sum, row) => sum + row.weight * row.value.raw, 0)
  const percentileRows = weighted.filter(row => row.value.pct !== null)
  const percentileWeight = percentileRows.reduce((sum, row) => sum + row.weight, 0)
  return {
    raw,
    z: weighted.reduce((sum, row) => sum + row.weight * row.value.z, 0),
    se: Math.sqrt(weighted.reduce((sum, row) => sum + (row.weight * row.value.se) ** 2, 0)),
    rel: weighted.reduce((sum, row) => sum + row.weight * row.value.rel, 0),
    pct: percentileWeight > 0
      ? percentileRows.reduce((sum, row) => sum + row.weight * (row.value.pct ?? 0), 0) / percentileWeight
      : null,
    n: weighted.reduce((sum, row) => sum + row.weight * row.value.n, 0),
  }
}

function poolDistributions(
  rows: WeightedSeason[],
  key: FeatureKey,
  fitted: FittedReliability,
  league: HitterSeason['league'],
): ProfileDistribution | undefined {
  const prior = fitted[league][key]
  if (!prior || prior.kind !== 'distribution') return undefined
  const available = rows.flatMap(row => {
    const distribution = row.season.source.distributions[key]
    return distribution && distribution.counts.length > 0
      ? [{ distribution, season: row.season.source.season, weight: row.weight }]
      : []
  })
  if (available.length === 0) return undefined
  const totalWeight = available.reduce((sum, row) => sum + row.weight, 0)
  const weighted = available.map(row => ({ ...row, weight: row.weight / totalWeight }))
  const categories = Math.max(...weighted.map(row => row.distribution.counts.length), prior.prior.length)
  const counts = Array.from({ length: categories }, (_, category) =>
    weighted.reduce((sum, row) => sum + row.weight * (row.distribution.counts[category] ?? 0), 0),
  )
  const leaguePrior = Array.from({ length: categories }, (_, category) =>
    weighted.reduce((sum, row) => {
      const seasonPrior = prior.seasonPriors[row.season] ?? prior.prior
      return sum + row.weight * (seasonPrior[category] ?? 0)
    }, 0),
  )
  const smoothed = smoothDistribution({ counts }, { prior: leaguePrior, kappa: prior.kappa })
  return { rawShares: normalizedShares(counts), shares: smoothed.shares, rel: smoothed.rel }
}

function distributionPrior(prior: DistributionPrior, season: number) {
  return { prior: prior.seasonPriors[season] ?? prior.prior, kappa: prior.kappa }
}

function normalizeSeasons(eligible: HitterSeason[], fitted: FittedReliability) {
  const posteriors = new Map<HitterSeason, PosteriorMap>()
  for (const season of eligible) {
    const values: PosteriorMap = {}
    for (const feature of FEATURES) {
      const raw = season.values[feature.key]
      if (!raw) continue
      const value = posterior(raw, fitted[season.league][feature.key], season.season)
      if (value) values[feature.key] = value
    }
    posteriors.set(season, values)
  }

  const referencePools = new Map<string, ReferencePool>()
  const referencePool = (season: HitterSeason, feature: FeatureDef): ReferencePool => {
    const position = feature.key === 'defensiveValue' ? primaryPosition(season) : undefined
    const bats = PLATOON_GAPS.has(feature.key) ? season.bats : undefined
    const scope = position !== undefined ? `position:${position}` : bats !== undefined ? `bats:${bats}` : 'all'
    const key = `${season.league}:${season.season}:${feature.key}:${scope}`
    const cached = referencePools.get(key)
    if (cached) return cached
    const values = eligible.flatMap(candidate => {
      if (candidate.league !== season.league || candidate.season !== season.season || candidate.pa < MIN_REFERENCE_PA) return []
      if (position !== undefined && primaryPosition(candidate) !== position) return []
      if (bats !== undefined && candidate.bats !== bats) return []
      const value = posteriors.get(candidate)?.[feature.key]
      return value ? [value.value] : []
    })
    const pool = { values, median: median(values), scale: robustScale(values), position, bats }
    referencePools.set(key, pool)
    return pool
  }

  return eligible.map(source => {
    const values: NormalizedSeason['values'] = {}
    const distributions: NormalizedSeason['distributions'] = {}
    const metadata: ProfileMetadata['referencePools'] = {}
    for (const feature of FEATURES) {
      const raw = source.values[feature.key]
      const posteriorValue = posteriors.get(source)?.[feature.key]
      if (raw && posteriorValue && feature.kind !== 'distribution' && feature.kind !== 'position') {
        if (feature.key === 'age') {
          values.age = { raw: raw.value, z: raw.value / 3, se: 0, rel: posteriorValue.rel, pct: null, n: raw.n }
        } else {
          const pool = referencePool(source, feature)
          if (pool.values.length > 0) {
            values[feature.key] = {
              raw: raw.value,
              z: (posteriorValue.value - pool.median) / pool.scale,
              se: posteriorValue.se / pool.scale,
              rel: posteriorValue.rel,
              pct: midrankPercentile(pool.values, posteriorValue.value),
              n: raw.n,
            }
            if (feature.key === 'defensiveValue' || PLATOON_GAPS.has(feature.key)) {
              metadata[feature.key] = {
                size: pool.values.length,
                median: pool.median,
                scale: pool.scale,
                ...(pool.position !== undefined ? { position: pool.position } : {}),
                ...(pool.bats !== undefined ? { bats: pool.bats } : {}),
              }
            }
          }
        }
      }

      const distribution = source.distributions[feature.key]
      const prior = fitted[source.league][feature.key]
      if (distribution && prior?.kind === 'distribution') {
        const smoothed = smoothDistribution(distribution, distributionPrior(prior, source.season))
        distributions[feature.key] = {
          rawShares: normalizedShares(distribution.counts),
          shares: smoothed.shares,
          rel: smoothed.rel,
        }
      }
    }
    return { source, values, distributions, referencePools: metadata }
  })
}

export function buildProfiles(seasons: HitterSeason[]): ProfileWithMetadata[] {
  const grouped = new Map<string, HitterSeason>()
  for (const season of seasons) {
    if (season.pa <= 0 || (season.roles.length > 0 && season.roles.every(role => role.position === 'P'))) continue
    grouped.set(`${season.league}:${season.playerId}:${season.season}`, season)
  }
  const eligible = [...grouped.values()]
  const reliability = new Map<number, FittedReliability>()
  const fittedAsOf = (asOfSeason: number) => {
    const cached = reliability.get(asOfSeason)
    if (cached) return cached
    const fitted = fitReliability(eligible.filter(season => season.season <= asOfSeason))
    reliability.set(asOfSeason, fitted)
    return fitted
  }
  const asOfSeasons = [...new Set(eligible.map(season => season.season))].sort((a, b) => a - b)
  const profiles: ProfileWithMetadata[] = []
  for (const asOfSeason of asOfSeasons) {
    const permissible = eligible.filter(season => season.season <= asOfSeason)
    const fitted = fittedAsOf(asOfSeason)
    const normalized = normalizeSeasons(permissible, fitted)
    const byPlayer = new Map<string, NormalizedSeason[]>()
    for (const season of normalized) {
      const key = `${season.source.league}:${season.source.playerId}`
      const playerSeasons = byPlayer.get(key) ?? []
      playerSeasons.push(season)
      byPlayer.set(key, playerSeasons)
    }

    for (const playerSeasons of byPlayer.values()) {
      playerSeasons.sort((a, b) => a.source.season - b.source.season)
      const index = playerSeasons.findIndex(season => season.source.season === asOfSeason)
      if (index < 0) continue
      const current = playerSeasons[index]
      const trailing = playerSeasons.slice(Math.max(0, index - 2), index + 1).reverse()
      const baseWeight = trailing.reduce((sum, _, row) => sum + RECENCY_WEIGHTS[row], 0)
      const rows = trailing.map((season, row) => ({ season, weight: RECENCY_WEIGHTS[row] / baseWeight }))
      const values: HitterProfile['values'] = {}
      const distributions: HitterProfile['distributions'] = {}
      for (const feature of FEATURES) {
        if (feature.kind === 'position') continue
        const featureRows = CANDIDATE_SEASON_FEATURES.has(feature.key)
          ? rows.filter(row => row.season === current)
          : rows
        if (feature.kind === 'distribution') {
          const distribution = poolDistributions(featureRows, feature.key, fitted, current.source.league)
          if (distribution) distributions[feature.key] = distribution
        } else {
          const value = poolValues(featureRows, feature)
          if (value) values[feature.key] = value
        }
      }
      const { values: _values, distributions: _distributions, ...identity } = current.source
      profiles.push({
        ...identity,
        teams: [...current.source.teams],
        roles: current.source.roles.map(role => ({ ...role })),
        seasons: rows.map(row => row.season.source.season).sort((a, b) => a - b),
        values,
        distributions,
        metadata: { referencePools: current.referencePools },
      })
    }
  }

  return profiles.sort((a, b) =>
    a.league.localeCompare(b.league) || a.playerId - b.playerId || a.season - b.season,
  )
}
