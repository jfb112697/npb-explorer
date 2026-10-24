export const PARK_COMPONENTS = ['singles', 'doubles', 'triples', 'homeRuns', 'walks', 'strikeouts'] as const

export type ParkComponent = typeof PARK_COMPONENTS[number]
export type Counts = Partial<Record<ParkComponent, number>>
export type ParkFactors = Record<ParkComponent, number>

export interface ParkSplit {
  pa: number
  events: Counts
}

export interface NpbParkTeamSeason {
  season: number
  teamId: number
  home: ParkSplit
  away: ParkSplit
}

export interface MlbParkFactorRow {
  teamId: number
  n_pa: number
  index_1b: number
  index_2b: number
  index_3b: number
  index_hr: number
  index_bb: number
  index_so: number
}

type Estimate = {
  logRaw: Counts
  samplingVariance: Counts
}

const MLB_INDICES = {
  singles: 'index_1b',
  doubles: 'index_2b',
  triples: 'index_3b',
  homeRuns: 'index_hr',
  walks: 'index_bb',
  strikeouts: 'index_so',
} as const

export function regressParkFactor(logRaw: number, samplingVariance: number, betweenVariance: number) {
  const reliability = betweenVariance > 0 ? betweenVariance / (betweenVariance + samplingVariance) : 0
  return Math.exp(logRaw * reliability)
}

export function adjustHomeAwayEvents(home: Counts, away: Counts, factors: Counts) {
  return Object.fromEntries(PARK_COMPONENTS.map(key => [
    key, (away[key] ?? 0) + (home[key] ?? 0) / (factors[key] ?? 1),
  ])) as ParkFactors
}

function betweenParkVariance(estimates: Estimate[], key: ParkComponent) {
  if (estimates.length < 2) return 0
  const logs = estimates.map(estimate => estimate.logRaw[key] ?? 0)
  const mean = logs.reduce((sum, value) => sum + value, 0) / logs.length
  const variance = logs.reduce((sum, value) => sum + (value - mean) ** 2, 0) / logs.length
  const samplingVariance = estimates.reduce(
    (sum, estimate) => sum + (estimate.samplingVariance[key] ?? Number.POSITIVE_INFINITY),
    0,
  ) / estimates.length
  return Math.max(0, variance - samplingVariance)
}

function regressEstimates(estimates: Map<number, Estimate>) {
  const rows = [...estimates.values()]
  return new Map<number, ParkFactors>([...estimates].map(([teamId, estimate]) => [
    teamId,
    Object.fromEntries(PARK_COMPONENTS.map(key => [
      key,
      regressParkFactor(
        estimate.logRaw[key] ?? 0,
        estimate.samplingVariance[key] ?? Number.POSITIVE_INFINITY,
        betweenParkVariance(rows, key),
      ),
    ])) as ParkFactors,
  ]))
}

export function buildNpbParkFactors(totals: NpbParkTeamSeason[], asOfSeason: number) {
  const byTeam = new Map<number, NpbParkTeamSeason[]>()
  for (const total of totals) {
    if (total.season > asOfSeason) continue
    const teamTotals = byTeam.get(total.teamId) ?? []
    teamTotals.push(total)
    byTeam.set(total.teamId, teamTotals)
  }
  const estimates = new Map<number, Estimate>()
  for (const [teamId, teamTotals] of byTeam) {
    const trailing = teamTotals.sort((a, b) => b.season - a.season).slice(0, 3)
    const logRaw: Counts = {}
    const samplingVariance: Counts = {}
    for (const key of PARK_COMPONENTS) {
      const homeEvents = trailing.reduce((sum, total) => sum + (total.home.events[key] ?? 0), 0) + 0.5
      const awayEvents = trailing.reduce((sum, total) => sum + (total.away.events[key] ?? 0), 0) + 0.5
      const homePa = trailing.reduce((sum, total) => sum + total.home.pa, 0)
      const awayPa = trailing.reduce((sum, total) => sum + total.away.pa, 0)
      logRaw[key] = homePa > 0 && awayPa > 0
        ? Math.log((homeEvents / homePa) / (awayEvents / awayPa))
        : 0
      samplingVariance[key] = 1 / homeEvents + 1 / awayEvents
    }
    estimates.set(teamId, { logRaw, samplingVariance })
  }
  return regressEstimates(estimates)
}

export function buildMlbParkFactors(rows: MlbParkFactorRow[], leagueEventRates: Counts) {
  const estimates = new Map<number, Estimate>()
  for (const row of rows) {
    const logRaw: Counts = {}
    const samplingVariance: Counts = {}
    for (const key of PARK_COMPONENTS) {
      logRaw[key] = Math.log(row[MLB_INDICES[key]] / 100)
      const eventRate = leagueEventRates[key] ?? 0
      samplingVariance[key] = row.n_pa > 0 && eventRate > 0
        ? 1 / (row.n_pa * eventRate)
        : Number.POSITIVE_INFINITY
    }
    estimates.set(row.teamId, { logRaw, samplingVariance })
  }
  return regressEstimates(estimates)
}
