import { MIN_FALLBACK_PA, MIN_REGULAR_PA } from './config.ts'
import { jensenShannon, median } from './normalize.ts'
import type {
  BlockComparison,
  BlockDef,
  BlockKey,
  CompModel,
  Comparison,
  Explanation,
  FeatureDef,
  FeatureDistance,
  FeatureKey,
  HitterProfile,
  ModelConfig,
  NormalizedFeature,
  Role,
} from './types.ts'

interface CompareOptions {
  allowFallback?: boolean
  blockMultipliers?: Partial<Record<BlockKey, number>>
}

interface FeatureValue {
  distance: number
  reliability: number
  target: NormalizedFeature | null
  candidate: NormalizedFeature | null
  targetText: string
  candidateText: string
}

export function fitDistributionScale(profiles: HitterProfile[], key: FeatureKey) {
  const rows = profiles.filter(profile => profile.pa >= 250 && profile.distributions[key]).sort((a, b) =>
    a.season - b.season || a.playerId - b.playerId,
  )
  const distances = []
  for (let index = 0; index < rows.length; index++) {
    let other = index + 1
    while (other < rows.length && rows[other].playerId === rows[index].playerId) other++
    if (other >= rows.length) break
    distances.push(jensenShannon(rows[index].distributions[key]!.shares, rows[other].distributions[key]!.shares))
  }
  if (distances.length === 0) throw new Error(`No MLB pairs available for ${key}.`)
  return Math.max(1e-6, median(distances) / (2 / Math.sqrt(Math.PI)))
}

const CORE_BLOCKS = [
  ['production', 'Production'],
  ['discipline', 'Swing decisions and contact'],
  ['power', 'Power'],
] as const
const INFIELD = new Set(['1B', '2B', '3B', 'SS'])
const OUTFIELD = new Set(['LF', 'CF', 'RF'])
const DH_COMPATIBLE = new Set(['1B', 'LF', 'RF'])

function primaryRole(roles: Role[]) {
  return [...roles].sort((a, b) => b.innings - a.innings || b.games - a.games)[0]
}

function roleDistance(target: string, candidate: string) {
  if (target === candidate) return 0
  if (target === 'C' || candidate === 'C') return null
  if ((target === 'DH' && DH_COMPATIBLE.has(candidate)) ||
      (candidate === 'DH' && DH_COMPATIBLE.has(target))) return 1.25
  if ((INFIELD.has(target) && INFIELD.has(candidate)) ||
      (OUTFIELD.has(target) && OUTFIELD.has(candidate))) return 0.75
  return null
}

export function positionCompatibility(targetRoles: Role[], candidateRoles: Role[]) {
  const targetPrimary = primaryRole(targetRoles)
  const candidatePrimary = primaryRole(candidateRoles)
  if (!targetPrimary || !candidatePrimary) {
    return { compatible: false, distance: null, usedSecondary: false }
  }

  const targetInnings = targetRoles.reduce((sum, role) => sum + role.innings, 0)
  const candidateInnings = candidateRoles.reduce((sum, role) => sum + role.innings, 0)
  const qualifying = (roles: Role[], primary: Role, totalInnings: number) => roles.filter(role =>
    role === primary || role.innings >= 0.20 * totalInnings || role.games >= 20,
  )
  let best: { distance: number; usedSecondary: boolean } | null = null
  for (const target of qualifying(targetRoles, targetPrimary, targetInnings)) {
    for (const candidate of qualifying(candidateRoles, candidatePrimary, candidateInnings)) {
      const base = roleDistance(target.position, candidate.position)
      if (base === null) continue
      const usedSecondary = target !== targetPrimary || candidate !== candidatePrimary
      const distance = base + (usedSecondary ? 0.25 : 0)
      if (!best || distance < best.distance) best = { distance, usedSecondary }
    }
  }
  return best
    ? { compatible: true, ...best }
    : { compatible: false, distance: null, usedSecondary: false }
}

function formatValue(value: number, definition: FeatureDef) {
  if (!Number.isFinite(value)) return '–'
  switch (definition.format) {
    case 'avg': {
      const text = value.toFixed(3)
      return text.startsWith('0.') ? text.slice(1) : text.startsWith('-0.') ? `-${text.slice(2)}` : text
    }
    case 'pct': return `${(value * 100).toFixed(1)}%`
    case 'dec1':
    case 'speed': return value.toFixed(1)
    case 'dec2': return value.toFixed(2)
    case 'signed': return `${value > 0 ? '+' : ''}${value.toFixed(1)}`
    case 'int': return String(Math.round(value))
    case 'custom': return String(value)
  }
}

function formatDistribution(shares: number[]) {
  return shares.map(share => `${(share * 100).toFixed(1)}%`).join(' / ')
}

function scalarValue(
  definition: FeatureDef,
  target: NormalizedFeature,
  candidate: NormalizedFeature,
): FeatureValue {
  const distance = Math.min(3, Math.abs(target.z - candidate.z) /
    Math.sqrt(1 + target.se ** 2 + candidate.se ** 2))
  return {
    distance,
    reliability: Math.sqrt(target.rel * candidate.rel),
    target,
    candidate,
    targetText: formatValue(target.raw, definition),
    candidateText: formatValue(candidate.raw, definition),
  }
}

function featureValue(
  definition: FeatureDef,
  target: HitterProfile,
  candidate: HitterProfile,
  config: ModelConfig,
): FeatureValue | null {
  if (definition.kind === 'position') {
    const compatibility = positionCompatibility(target.roles, candidate.roles)
    if (!compatibility.compatible || compatibility.distance === null) return null
    const targetPrimary = primaryRole(target.roles)
    const candidatePrimary = primaryRole(candidate.roles)
    return {
      distance: compatibility.distance,
      reliability: 1,
      target: null,
      candidate: null,
      targetText: targetPrimary?.position ?? '–',
      candidateText: candidatePrimary?.position ?? '–',
    }
  }
  if (definition.kind === 'distribution') {
    const targetDistribution = target.distributions[definition.key]
    const candidateDistribution = candidate.distributions[definition.key]
    if (!targetDistribution || !candidateDistribution) return null
    const scale = config.distributionScales[definition.key] ?? 1
    return {
      distance: Math.min(3, jensenShannon(targetDistribution.shares, candidateDistribution.shares) / scale),
      reliability: Math.sqrt(targetDistribution.rel * candidateDistribution.rel),
      target: null,
      candidate: null,
      targetText: formatDistribution(targetDistribution.rawShares),
      candidateText: formatDistribution(candidateDistribution.rawShares),
    }
  }
  const targetValue = target.values[definition.key]
  const candidateValue = candidate.values[definition.key]
  return targetValue && candidateValue ? scalarValue(definition, targetValue, candidateValue) : null
}

function missingFeature(definition: FeatureDef): FeatureDistance {
  return {
    key: definition.key,
    block: definition.block,
    available: false,
    weight: 0,
    typical: null,
    distance: null,
    contribution: null,
    target: null,
    candidate: null,
    targetText: '–',
    candidateText: '–',
  }
}

export function compareProfiles(
  target: HitterProfile,
  candidate: HitterProfile,
  config: ModelConfig,
  options: CompareOptions = {},
): Comparison {
  const compatibility = positionCompatibility(target.roles, candidate.roles)
  const features: FeatureDistance[] = []
  const blocks: BlockComparison[] = []
  const coreCoverage: Comparison['coreCoverage'] = { production: 0, discipline: 0, power: 0 }
  let coverage = 0
  let effectiveWeightTotal = 0

  const weightedBlocks: {
    block: BlockDef
    rows: FeatureDistance[]
    values: (FeatureValue | null)[]
    weight: number
  }[] = []
  for (const block of config.blocks) {
    const definitions = config.features.filter(feature => feature.block === block.key)
    const values = definitions.map(definition => featureValue(definition, target, candidate, config))
    const rows = definitions.map((definition, index) => {
      const value = values[index]
      if (!value) return missingFeature(definition)
      return {
        key: definition.key,
        block: definition.block,
        available: true,
        weight: 0,
        typical: null,
        distance: value.distance,
        contribution: null,
        target: value.target,
        candidate: value.candidate,
        targetText: value.targetText,
        candidateText: value.candidateText,
      } satisfies FeatureDistance
    })
    const blockCoverage = definitions.reduce((sum, definition, index) =>
      sum + (rows[index].available ? definition.weight : 0), 0)
    const reliability = blockCoverage > 0
      ? definitions.reduce((sum, definition, index) =>
          sum + definition.weight * (values[index]?.reliability ?? 0), 0) / blockCoverage
      : 0
    const influenceTotal = definitions.reduce((sum, definition, index) =>
      sum + definition.weight * (values[index]?.reliability ?? 0), 0)
    const blockDistance = influenceTotal > 0
      ? definitions.reduce((sum, definition, index) =>
          sum + definition.weight * (values[index]?.reliability ?? 0) * (rows[index].distance ?? 0), 0) / influenceTotal
      : null
    const effectiveWeight = block.weight * reliability * (options.blockMultipliers?.[block.key] ?? 1)
    weightedBlocks.push({ block, rows, values, weight: effectiveWeight })
    effectiveWeightTotal += effectiveWeight
    coverage += block.weight * blockCoverage
    if (block.key in coreCoverage) coreCoverage[block.key as keyof typeof coreCoverage] = blockCoverage
    blocks.push({ key: block.key, distance: blockDistance, weight: 0, coverage: blockCoverage, reliability })
    features.push(...rows)
  }

  for (const [blockIndex, weighted] of weightedBlocks.entries()) {
    const definitions = config.features.filter(feature => feature.block === weighted.block.key)
    const influenceTotal = definitions.reduce((sum, definition, index) =>
      sum + definition.weight * (weighted.values[index]?.reliability ?? 0), 0)
    const normalizedBlockWeight = effectiveWeightTotal > 0 ? weighted.weight / effectiveWeightTotal : 0
    blocks[blockIndex].weight = normalizedBlockWeight
    for (const [index, definition] of definitions.entries()) {
      if (!weighted.rows[index].available || influenceTotal <= 0) continue
      const influence = definition.weight * (weighted.values[index]?.reliability ?? 0)
      weighted.rows[index].weight = normalizedBlockWeight * influence / influenceTotal
    }
  }

  const distance = effectiveWeightTotal > 0
    ? weightedBlocks.reduce((sum, weighted, index) =>
        sum + weighted.weight * (blocks[index].distance ?? 0), 0) / effectiveWeightTotal
    : null
  const reasons: string[] = []
  if (candidate.pa < MIN_FALLBACK_PA) reasons.push('Candidate has fewer than 150 PA.')
  else if (candidate.pa < MIN_REGULAR_PA && !options.allowFallback) {
    reasons.push('Regular ranking requires 250 PA; enable the small-sample fallback.')
  }
  if (target.bats !== candidate.bats) reasons.push('Batting side does not match.')
  if (!compatibility.compatible) reasons.push('Defensive roles are not compatible.')
  for (const [key, label] of CORE_BLOCKS) {
    if (coreCoverage[key] < 0.60) reasons.push(`${label} has less than 60% common feature coverage.`)
  }
  if (coverage < 0.70) reasons.push('Total common block coverage is below 70%.')

  return {
    eligible: reasons.length === 0,
    reasons,
    fallback: options.allowFallback === true && candidate.pa >= MIN_FALLBACK_PA && candidate.pa < MIN_REGULAR_PA,
    distance: reasons.length === 0 ? distance : null,
    coverage,
    coreCoverage,
    features,
    blocks,
  }
}

export function assessDistance(
  distance: number,
  coverage: number,
  model: CompModel,
): 'Strong' | 'Usable' | 'Weak' | 'No close comp' {
  if (!Number.isFinite(distance) || coverage < 0.70) return 'No close comp'
  if (distance <= model.calibration.strong) return 'Strong'
  if (distance <= model.calibration.usable) return 'Usable'
  if (distance <= model.calibration.noComp) return 'Weak'
  return 'No close comp'
}

export function explainPair(
  target: HitterProfile,
  candidate: HitterProfile,
  candidates: HitterProfile[],
  config: ModelConfig,
): Explanation {
  const pool = candidates.map(profile => ({ profile, comparison: compareProfiles(target, profile, config, { allowFallback: true }) }))
  const eligible = pool.filter(row => row.comparison.eligible && row.comparison.distance !== null)
  const ranked = [...eligible].sort((a, b) => (a.comparison.distance ?? 0) - (b.comparison.distance ?? 0))
  const rankIndex = ranked.findIndex(row => row.profile.playerId === candidate.playerId && row.profile.season === candidate.season)
  const comparison = compareProfiles(target, candidate, config, { allowFallback: true })

  for (const feature of comparison.features) {
    if (!feature.available || feature.distance === null) continue
    const distances = eligible.flatMap(row => {
      const value = row.comparison.features.find(item => item.key === feature.key)
      return value?.available && value.distance !== null ? [value.distance] : []
    })
    if (distances.length === 0) continue
    feature.typical = median(distances)
    feature.contribution = feature.weight * (feature.distance - feature.typical)
  }
  const available = comparison.features.filter(feature =>
    feature.available && feature.typical !== null && feature.contribution !== null,
  )
  return {
    comparison,
    typicalDistance: available.reduce((sum, row) => sum + row.weight * (row.typical ?? 0), 0),
    contributionSum: available.reduce((sum, row) => sum + (row.contribution ?? 0), 0),
    rank: rankIndex >= 0 ? rankIndex + 1 : null,
    eligibleCandidates: eligible.length,
  }
}
