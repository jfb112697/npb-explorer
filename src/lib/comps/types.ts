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
  calibration: {
    queryLeague: LeagueId
    candidateLeague: LeagueId
    throughSeason: number
    nearestDistances: number[]
    strong: number
    usable: number
    noComp: number
  }
  sources: Record<string, string>
}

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
