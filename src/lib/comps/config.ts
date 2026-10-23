import type { BlockDef, FeatureDef, ModelConfig } from './types.ts'

export const MIN_REGULAR_PA = 250
export const MIN_FALLBACK_PA = 150
export const WEIGHT_VARIATIONS = 200

export const BLOCKS: BlockDef[] = [
  { key: 'production', label: 'Production', originalWeight: 0.12, weight: 0.12 / 0.93 },
  { key: 'discipline', label: 'Swing decisions and contact', originalWeight: 0.20, weight: 0.20 / 0.93 },
  { key: 'power', label: 'Power and contact quality', originalWeight: 0.17, weight: 0.17 / 0.93 },
  { key: 'spray', label: 'Spray and batted-ball shape', originalWeight: 0.09, weight: 0.09 / 0.93 },
  { key: 'pitchFamily', label: 'Pitch-family profile', originalWeight: 0.10, weight: 0.10 / 0.93 },
  { key: 'platoon', label: 'Platoon shape', originalWeight: 0.06, weight: 0.06 / 0.93 },
  { key: 'defense', label: 'Position and defense', originalWeight: 0.08, weight: 0.08 / 0.93 },
  { key: 'running', label: 'Baserunning and speed', originalWeight: 0.06, weight: 0.06 / 0.93 },
  { key: 'ageRole', label: 'Age, body, and playing-time role', originalWeight: 0.05, weight: 0.05 / 0.93 },
]

export const FEATURES: FeatureDef[] = [
  { key: 'woba', block: 'production', label: 'Park-neutral shared wOBA', weight: 0.70, kind: 'continuous', format: 'avg' },
  { key: 'wobacon', block: 'production', label: 'Park-neutral shared wOBA on contact', weight: 0.30, kind: 'continuous', format: 'avg' },

  { key: 'chase', block: 'discipline', label: 'Chase rate', weight: 0.20, kind: 'rate', format: 'pct' },
  { key: 'zSwing', block: 'discipline', label: 'Zone swing rate', weight: 0.10, kind: 'rate', format: 'pct' },
  { key: 'swing', block: 'discipline', label: 'Overall swing rate', weight: 0.08, kind: 'rate', format: 'pct' },
  { key: 'whiff', block: 'discipline', label: 'Whiff rate', weight: 0.18, kind: 'rate', format: 'pct' },
  { key: 'zContact', block: 'discipline', label: 'Zone contact rate', weight: 0.12, kind: 'rate', format: 'pct' },
  { key: 'oContact', block: 'discipline', label: 'Out-of-zone contact rate', weight: 0.08, kind: 'rate', format: 'pct' },
  { key: 'bbRate', block: 'discipline', label: 'Walk rate', weight: 0.12, kind: 'rate', format: 'pct' },
  { key: 'kRate', block: 'discipline', label: 'Strikeout rate', weight: 0.12, kind: 'rate', format: 'pct' },

  { key: 'iso', block: 'power', label: 'ISO', weight: 0.30, kind: 'continuous', format: 'avg' },
  { key: 'hrRate', block: 'power', label: 'HR/PA', weight: 0.25, kind: 'rate', format: 'pct' },
  { key: 'xbhRate', block: 'power', label: 'XBH/PA', weight: 0.20, kind: 'rate', format: 'pct' },
  { key: 'ev', block: 'power', label: 'Average exit velocity', weight: 0.07, kind: 'continuous', format: 'speed', reliabilityGroup: 'ev' },
  { key: 'la', block: 'power', label: 'Average launch angle', weight: 0.04, kind: 'continuous', format: 'dec1', reliabilityGroup: 'la' },
  { key: 'hardHit', block: 'power', label: 'Hard-hit rate', weight: 0.05, kind: 'rate', format: 'pct' },
  { key: 'barrel', block: 'power', label: 'Barrel rate', weight: 0.05, kind: 'rate', format: 'pct' },
  { key: 'batSpeed', block: 'power', label: 'Average bat speed', weight: 0.04, kind: 'continuous', format: 'speed', reliabilityGroup: 'batSpeed' },

  { key: 'sprayDistribution', block: 'spray', label: 'Smoothed pull/center/opposite Jensen–Shannon distance', weight: 0.75, kind: 'distribution', format: 'custom' },
  { key: 'goAo', block: 'spray', label: 'Log-smoothed GO/AO tilt', weight: 0.25, kind: 'continuous', format: 'dec2' },

  { key: 'fbRv100', block: 'pitchFamily', label: 'Fastball RV/100', weight: 0.15, kind: 'continuous', format: 'signed' },
  { key: 'brRv100', block: 'pitchFamily', label: 'Breaking-ball RV/100', weight: 0.15, kind: 'continuous', format: 'signed' },
  { key: 'osRv100', block: 'pitchFamily', label: 'Off-speed RV/100', weight: 0.15, kind: 'continuous', format: 'signed' },
  { key: 'fbSlg', block: 'pitchFamily', label: 'Fastball SLG', weight: 0.10, kind: 'continuous', format: 'avg' },
  { key: 'brSlg', block: 'pitchFamily', label: 'Breaking-ball SLG', weight: 0.10, kind: 'continuous', format: 'avg' },
  { key: 'osSlg', block: 'pitchFamily', label: 'Off-speed SLG', weight: 0.10, kind: 'continuous', format: 'avg' },
  { key: 'pitchMixDistribution', block: 'pitchFamily', label: 'Three-family pitch-mix Jensen–Shannon distance', weight: 0.25, kind: 'distribution', format: 'custom' },

  { key: 'vsLeftOps', block: 'platoon', label: 'Shrunken OPS vs LHP', weight: 0.25, kind: 'continuous', format: 'avg' },
  { key: 'vsRightOps', block: 'platoon', label: 'Shrunken OPS vs RHP', weight: 0.25, kind: 'continuous', format: 'avg' },
  { key: 'platoonOpsGap', block: 'platoon', label: 'OPS asymmetry, vs LHP minus vs RHP', weight: 0.20, kind: 'continuous', format: 'signed' },
  { key: 'platoonKGap', block: 'platoon', label: 'K-rate asymmetry, vs LHP minus vs RHP', weight: 0.15, kind: 'continuous', format: 'signed' },
  { key: 'platoonBbGap', block: 'platoon', label: 'BB-rate asymmetry, vs LHP minus vs RHP', weight: 0.15, kind: 'continuous', format: 'signed' },

  { key: 'positionMatch', block: 'defense', label: 'Compatible-position distance', weight: 0.30, kind: 'position', format: 'custom' },
  { key: 'defensiveValue', block: 'defense', label: 'Same-position-normalized defensive value rate', weight: 0.50, kind: 'continuous', format: 'signed' },
  { key: 'defensiveWorkload', block: 'defense', label: 'Defensive workload share', weight: 0.20, kind: 'continuous', format: 'pct' },

  { key: 'sbAttemptRate', block: 'running', label: 'Steal attempt rate per time on first', weight: 0.30, kind: 'rate', format: 'pct' },
  { key: 'sbSuccess', block: 'running', label: 'Steal success rate', weight: 0.20, kind: 'rate', format: 'pct' },
  { key: 'wsbPerOpportunity', block: 'running', label: 'Opportunity-adjusted stolen-base runs per time on first', weight: 0.20, kind: 'continuous', format: 'signed' },
  { key: 'sprint', block: 'running', label: 'Within-league sprint-speed signal', weight: 0.15, kind: 'direct', format: 'speed', reliabilityCeiling: 0.25 },
  { key: 'triplesRate', block: 'running', label: 'Triples/PA', weight: 0.15, kind: 'rate', format: 'pct' },

  { key: 'age', block: 'ageRole', label: 'Seasonal-age distance', weight: 0.45, kind: 'direct', format: 'int' },
  { key: 'paPerTeamGame', block: 'ageRole', label: 'PA per team game', weight: 0.30, kind: 'continuous', format: 'dec1' },
  { key: 'height', block: 'ageRole', label: 'Height', weight: 0.125, kind: 'continuous', format: 'dec1' },
  { key: 'weight', block: 'ageRole', label: 'Weight', weight: 0.125, kind: 'continuous', format: 'dec1' },
]

export const MODEL_CONFIG: ModelConfig = {
  schema: 'overall-1',
  blocks: BLOCKS,
  features: FEATURES,
  variations: WEIGHT_VARIATIONS,
  distributionScales: { sprayDistribution: 1, pitchMixDistribution: 1 },
}
