export const PARK_COMPONENTS = ['singles', 'doubles', 'triples', 'homeRuns', 'walks', 'strikeouts'] as const

export type ParkComponent = typeof PARK_COMPONENTS[number]
export type Counts = Partial<Record<ParkComponent, number>>

export function regressParkFactor(logRaw: number, samplingVariance: number, betweenVariance: number) {
  const reliability = betweenVariance > 0 ? betweenVariance / (betweenVariance + samplingVariance) : 0
  return Math.exp(logRaw * reliability)
}

export function adjustHomeAwayEvents(home: Counts, away: Counts, factors: Counts) {
  return Object.fromEntries(PARK_COMPONENTS.map(key => [
    key, (away[key] ?? 0) + (home[key] ?? 0) / (factors[key] ?? 1),
  ])) as Record<ParkComponent, number>
}
