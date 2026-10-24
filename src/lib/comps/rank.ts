import { MIN_REGULAR_PA } from './config.ts'
import { compareProfiles } from './distance.ts'
import { median } from './normalize.ts'
import type {
  BlockKey,
  FeatureKey,
  HitterProfile,
  ModelConfig,
  RankedCandidate,
  RankResult,
} from './types.ts'

interface RankingRow {
  profile: HitterProfile
  comparison: ReturnType<typeof compareProfiles>
  distance: number
  rank: number
  ranks: number[]
  distances: number[]
}

const HISTORICAL_TRACKING_FEATURES: FeatureKey[] = ['ev', 'la', 'hardHit', 'barrel', 'batSpeed', 'sprint']

export function quantileSorted(values: number[], probability: number) {
  if (values.length === 0) return Number.NaN
  const position = (values.length - 1) * probability
  const lower = Math.floor(position)
  const upper = Math.ceil(position)
  return values[lower] + (values[upper] - values[lower]) * (position - lower)
}

function fnv1a(value: string) {
  let hash = 0x811c9dc5
  for (let index = 0; index < value.length; index++) {
    hash = Math.imul(hash ^ value.charCodeAt(index), 0x01000193)
  }
  return hash >>> 0
}

function mulberry32(seed: number) {
  return () => {
    let value = seed += 0x6D2B79F5
    value = Math.imul(value ^ value >>> 15, value | 1)
    value ^= value + Math.imul(value ^ value >>> 7, value | 61)
    return ((value ^ value >>> 14) >>> 0) / 4294967296
  }
}

function generateBlockMultipliers(random: () => number, config: ModelConfig) {
  const multipliers = {} as Record<BlockKey, number>
  for (const block of config.blocks) {
    const first = Math.max(random(), Number.EPSILON)
    const second = random()
    const normal = Math.sqrt(-2 * Math.log(first)) * Math.cos(2 * Math.PI * second)
    multipliers[block.key] = Math.exp(0.20 * normal)
  }
  return multipliers
}

export function seededBlockMultipliers(seed: string, config: ModelConfig) {
  return generateBlockMultipliers(mulberry32(fnv1a(seed)), config)
}

function sortedVariedRows(
  target: HitterProfile,
  rows: RankingRow[],
  config: ModelConfig,
  blockMultipliers: Record<BlockKey, number>,
) {
  return rows.map(row => {
    const comparison = compareProfiles(target, row.profile, config, { blockMultipliers })
    if (comparison.distance === null) throw new Error('Eligible candidate has no distance.')
    return { row, distance: comparison.distance }
  }).sort((a, b) => a.distance - b.distance)
}

export function rankProfiles(
  target: HitterProfile,
  candidates: HitterProfile[],
  config: ModelConfig,
  variations = 200,
): RankResult {
  const rows: RankingRow[] = candidates.flatMap(profile => {
    const comparison = compareProfiles(target, profile, config)
    return comparison.eligible && comparison.distance !== null
      ? [{ profile, comparison, distance: comparison.distance, rank: 0, ranks: [], distances: [] }]
      : []
  })

  const unperturbed = [...rows].sort((a, b) => a.distance - b.distance)
  for (const [index, row] of unperturbed.entries()) row.rank = index + 1

  const selections = new Map<number, number>()
  const seed = `NPB:${target.playerId}:${target.season}`
  const random = mulberry32(fnv1a(seed))
  for (let variation = 0; variation < variations; variation++) {
    const multipliers = generateBlockMultipliers(random, config)
    const ranked = sortedVariedRows(target, rows, config, multipliers)
    const selectedPlayers = new Set<number>()
    for (const [index, { row, distance }] of ranked.entries()) {
      row.ranks.push(index + 1)
      row.distances.push(distance)
      if (selectedPlayers.size >= 5 || selectedPlayers.has(row.profile.playerId)) continue
      selectedPlayers.add(row.profile.playerId)
      selections.set(row.profile.playerId, (selections.get(row.profile.playerId) ?? 0) + 1)
    }
  }

  const ranked = rows.map(row => ({
    playerId: row.profile.playerId,
    season: row.profile.season,
    rank: row.rank,
    distance: row.distance,
    profile: row.profile,
    comparison: row.comparison,
    medianRank: variations > 0 ? median(row.ranks) : row.rank,
    medianDistance: variations > 0 ? median(row.distances) : row.distance,
    top5Stability: variations > 0 ? (selections.get(row.profile.playerId) ?? 0) / variations : 0,
  } satisfies RankedCandidate)).sort((a, b) => a.medianRank - b.medianRank || a.medianDistance - b.medianDistance)

  const top: RankedCandidate[] = []
  const selectedPlayers = new Set<number>()
  for (const row of ranked) {
    if (selectedPlayers.has(row.playerId)) continue
    selectedPlayers.add(row.playerId)
    top.push(row)
    if (top.length === 5) break
  }

  return {
    top,
    all: ranked.map(({ playerId, season, rank, distance }) => ({ playerId, season, rank, distance })),
  }
}

export function calibrateHistorical(
  profiles: HitterProfile[],
  config: ModelConfig,
  { minimumQueries = 30 }: { minimumQueries?: number } = {},
) {
  const regular = profiles.filter(profile => profile.pa >= MIN_REGULAR_PA)
  const distances: number[] = []

  for (const profile of regular) {
    const query = { ...profile, values: { ...profile.values } }
    if (query.season < 2026) {
      for (const key of HISTORICAL_TRACKING_FEATURES) delete query.values[key]
    }
    let nearest = Number.POSITIVE_INFINITY
    for (const candidate of regular) {
      if (candidate.playerId === query.playerId) continue
      const comparison = compareProfiles(query, candidate, config)
      if (comparison.eligible && comparison.distance !== null) nearest = Math.min(nearest, comparison.distance)
    }
    if (Number.isFinite(nearest)) distances.push(nearest)
  }

  if (distances.length < minimumQueries) {
    throw new Error(`Historical calibration requires ${minimumQueries} queries; received ${distances.length}.`)
  }
  const nearestDistances = distances.sort((a, b) => a - b)
  return {
    nearestDistances,
    strong: quantileSorted(nearestDistances, 0.25),
    usable: quantileSorted(nearestDistances, 0.60),
    noComp: quantileSorted(nearestDistances, 0.90),
  }
}

export function calibrateCrossLeague(
  profiles: HitterProfile[],
  candidates: HitterProfile[],
  config: ModelConfig,
  { minimumQueries = 30, throughSeason }: { minimumQueries?: number; throughSeason: number },
) {
  const regularCandidates = candidates.filter(profile => profile.pa >= MIN_REGULAR_PA)
  const distances: number[] = []
  for (const query of profiles.filter(profile => profile.pa >= MIN_REGULAR_PA && profile.season <= throughSeason)) {
    let nearest = Number.POSITIVE_INFINITY
    for (const candidate of regularCandidates) {
      if (candidate.league === query.league) continue
      const comparison = compareProfiles(query, candidate, config)
      if (comparison.eligible && comparison.distance !== null) nearest = Math.min(nearest, comparison.distance)
    }
    if (Number.isFinite(nearest)) distances.push(nearest)
  }
  if (distances.length < minimumQueries) {
    throw new Error(`Cross-league calibration requires ${minimumQueries} queries; received ${distances.length}.`)
  }
  const nearestDistances = distances.sort((a, b) => a - b)
  return {
    queryLeague: 'NPB',
    candidateLeague: 'MLB',
    throughSeason,
    nearestDistances,
    strong: quantileSorted(nearestDistances, 0.25),
    usable: quantileSorted(nearestDistances, 0.60),
    noComp: quantileSorted(nearestDistances, 0.90),
  } as const
}
