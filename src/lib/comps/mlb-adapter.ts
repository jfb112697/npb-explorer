/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { batValues, buildLeague, runValues } from '../stats.ts'
import type { Counts, PlayerInfo, SeasonFile, SeasonRow } from '../types.ts'
import { adjustHomeAwayEvents, buildMlbParkFactors } from './parks.ts'
import type { FeatureKey, HitterSeason, RawValue, Role } from './types.ts'

interface StatsRow {
  season?: string
  stat: Record<string, unknown>
  team?: { id: number; name: string }
  player: { id: number; fullName: string }
  numTeams?: number
  position?: { abbreviation: string }
}

interface Person {
  id: number
  fullName: string
  firstName?: string
  lastName?: string
  primaryNumber?: string
  birthDate?: string
  birthCity?: string
  birthStateProvince?: string
  birthCountry?: string
  height?: string
  weight?: number
  batSide?: { code: string }
  pitchHand?: { code: string }
}

interface ScheduleGame {
  gamePk: number
  gameType: string
  status: { codedGameState: string }
  teams: { home: { team: { id: number; name: string } }; away: { team: { id: number; name: string } } }
}

interface SourceRow { [key: string]: unknown }

export interface MlbPlayerInfo extends PlayerInfo {
  src: 'official'
}

export interface MlbHitterSeason extends HitterSeason {
  parkCoverageReason?: string
}

export interface MlbAdapterData {
  seasons: MlbHitterSeason[]
  players: MlbPlayerInfo[]
  teams: Record<string, { abbr: string; name: string }>
}

const MLB = fileURLToPath(new URL('../../../.cache/mlb/', import.meta.url))
const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T
const finite = (value: unknown) => {
  if (value === '' || value === null || value === undefined) return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}
const statNumber = (stat: Record<string, unknown>, key: string) => finite(stat[key]) ?? 0

const TEAM_ABBR: Record<number, string> = {
  108: 'LAA', 109: 'AZ', 110: 'BAL', 111: 'BOS', 112: 'CHC', 113: 'CIN', 114: 'CLE',
  115: 'COL', 116: 'DET', 117: 'HOU', 118: 'KC', 119: 'LAD', 120: 'WSH', 121: 'NYM',
  133: 'ATH', 134: 'PIT', 135: 'SD', 136: 'SEA', 137: 'SF', 138: 'STL', 139: 'TB',
  140: 'TEX', 141: 'TOR', 142: 'MIN', 143: 'PHI', 144: 'ATL', 145: 'CWS', 146: 'MIA',
  147: 'NYY', 158: 'MIL',
}

const COUNTING_STATS = new Set([
  'gamesPlayed', 'groundOuts', 'airOuts', 'runs', 'doubles', 'triples', 'homeRuns',
  'strikeOuts', 'baseOnBalls', 'intentionalWalks', 'hits', 'hitByPitch', 'atBats',
  'caughtStealing', 'stolenBases', 'groundIntoDoublePlay', 'numberOfPitches',
  'plateAppearances', 'totalBases', 'rbi', 'sacBunts', 'sacFlies', 'catchersInterference',
  'games', 'assists', 'putOuts', 'errors', 'chances', 'doublePlays', 'triplePlays',
])

function groupByPlayer(rows: StatsRow[]) {
  const grouped = new Map<number, StatsRow[]>()
  for (const row of rows) {
    const playerRows = grouped.get(row.player.id) ?? []
    playerRows.push(row)
    grouped.set(row.player.id, playerRows)
  }
  return grouped
}

function combinedStat(rows: StatsRow[]) {
  if (rows.length === 1) return rows[0].stat
  const stat: Record<string, unknown> = {}
  for (const key of COUNTING_STATS) {
    stat[key] = rows.reduce((sum, row) => sum + statNumber(row.stat, key), 0)
  }
  stat.age = Math.max(...rows.map(row => statNumber(row.stat, 'age')))
  return stat
}

function selectStat(rows: StatsRow[] | undefined) {
  if (!rows?.length) return null
  const aggregate = rows.find(row => (row.numTeams ?? 1) > 1)
  return {
    stat: aggregate?.stat ?? combinedStat(rows),
    teamId: (aggregate ?? rows[rows.length - 1]).team?.id ?? 0,
    numTeams: aggregate?.numTeams ?? rows.length,
    aggregate: aggregate !== undefined,
    position: (aggregate ?? rows[rows.length - 1]).position?.abbreviation,
  }
}

function battingCounts(stat: Record<string, unknown>, custom?: SourceRow): Counts {
  const battedBall = finite(custom?.batted_ball) ?? 0
  const inZoneSwing = finite(custom?.in_zone_swing) ?? 0
  const outZoneSwing = finite(custom?.out_zone_swing) ?? 0
  const inZoneMiss = finite(custom?.in_zone_swing_miss) ?? 0
  const outZoneMiss = finite(custom?.out_zone_swing_miss) ?? 0
  const b: Counts = {
    g: statNumber(stat, 'gamesPlayed'),
    pa: statNumber(stat, 'plateAppearances'),
    ab: statNumber(stat, 'atBats'),
    r: statNumber(stat, 'runs'),
    h: statNumber(stat, 'hits'),
    d: statNumber(stat, 'doubles'),
    t: statNumber(stat, 'triples'),
    hr: statNumber(stat, 'homeRuns'),
    rbi: statNumber(stat, 'rbi'),
    sb: statNumber(stat, 'stolenBases'),
    bb: statNumber(stat, 'baseOnBalls'),
    ibb: statNumber(stat, 'intentionalWalks'),
    so: statNumber(stat, 'strikeOuts'),
    hbp: statNumber(stat, 'hitByPitch'),
    sh: statNumber(stat, 'sacBunts'),
    sf: statNumber(stat, 'sacFlies'),
    go: statNumber(stat, 'groundOuts'),
    ao: statNumber(stat, 'airOuts'),
    gidp: statNumber(stat, 'groundIntoDoublePlay'),
  }
  if (custom) {
    b.n = finite(custom.pitch_count) ?? b.pa
    b.z = finite(custom.in_zone) ?? 0
    b.sw = inZoneSwing + outZoneSwing
    b.wh = inZoneMiss + outZoneMiss
    b.zsw = inZoneSwing
    b.osw = outZoneSwing
    b.zct = inZoneSwing - inZoneMiss
    b.oct = outZoneSwing - outZoneMiss
    b.pl = (finite(custom.pull_percent) ?? 0) * battedBall / 100
    b.ce = (finite(custom.straightaway_percent) ?? 0) * battedBall / 100
    b.op = (finite(custom.opposite_percent) ?? 0) * battedBall / 100
  }
  return b
}

function components(b: Counts) {
  return {
    singles: (b.h ?? 0) - (b.d ?? 0) - (b.t ?? 0) - (b.hr ?? 0),
    doubles: b.d ?? 0,
    triples: b.t ?? 0,
    homeRuns: b.hr ?? 0,
    walks: b.bb ?? 0,
    strikeouts: b.so ?? 0,
  }
}

function splitComponents(row: ReturnType<typeof selectStat>) {
  if (!row) return { pa: 0, singles: 0, doubles: 0, triples: 0, homeRuns: 0, walks: 0, strikeouts: 0 }
  return { pa: statNumber(row.stat, 'plateAppearances'), ...components(battingCounts(row.stat)) }
}

function replaceComponents(b: Counts, officialPa: number, adjusted: ReturnType<typeof components>) {
  const out = { ...b }
  out.d = adjusted.doubles
  out.t = adjusted.triples
  out.hr = adjusted.homeRuns
  out.bb = adjusted.walks
  out.so = adjusted.strikeouts
  out.h = adjusted.singles + adjusted.doubles + adjusted.triples + adjusted.homeRuns
  out.ab = (b.ab ?? 0) + out.h - (b.h ?? 0) + out.so - (b.so ?? 0)
  out.pa = officialPa + out.h - (b.h ?? 0) + out.bb - (b.bb ?? 0) + out.so - (b.so ?? 0)
  return out
}

function emptyComponents() {
  return { singles: 0, doubles: 0, triples: 0, homeRuns: 0, walks: 0, strikeouts: 0 }
}

function addComponents(target: ReturnType<typeof emptyComponents>, source: ReturnType<typeof emptyComponents>) {
  for (const key of Object.keys(target) as (keyof typeof target)[]) target[key] += source[key]
}

function parseInnings(value: unknown) {
  if (value === '' || value === null || value === undefined) return null
  const match = String(value).match(/^(\d+)(?:\.([0-2]))?$/)
  if (!match) return null
  return Number(match[1]) + Number(match[2] ?? 0) / 3
}

function fieldingRoles(rows: StatsRow[] | undefined) {
  const byPosition = new Map<string, StatsRow[]>()
  for (const row of rows ?? []) {
    const position = row.position?.abbreviation
    if (!position) continue
    const positionRows = byPosition.get(position) ?? []
    positionRows.push(row)
    byPosition.set(position, positionRows)
  }
  const roles: Role[] = []
  for (const [position, positionRows] of byPosition) {
    const detailed = positionRows.filter(row => (row.numTeams ?? 1) === 1)
    const selected = detailed.length > 0 ? detailed : positionRows
    const innings = selected.reduce((sum, row) => sum + (parseInnings(row.stat.innings) ?? 0), 0)
    const games = selected.reduce((sum, row) => sum + statNumber(row.stat, 'games'), 0)
    roles.push({ position, innings, games })
  }
  return roles
}

function addValue(
  values: Partial<Record<FeatureKey, RawValue>>,
  key: FeatureKey,
  value: number | null | undefined,
  n: number,
  x?: number,
) {
  if (value === null || value === undefined || !Number.isFinite(value) || !Number.isFinite(n) || n <= 0) return
  values[key] = { value, n, ...(x !== undefined ? { x } : {}) }
}

function heightCm(height: string | undefined) {
  const match = height?.match(/^(\d+)'\s*(\d+)"/)
  return match ? (Number(match[1]) * 12 + Number(match[2])) * 2.54 : null
}

function seasonalAge(born: string | undefined, season: number) {
  if (!born) return null
  const date = new Date(`${born}T00:00:00Z`)
  if (!Number.isFinite(date.getTime())) return null
  let age = season - date.getUTCFullYear()
  if (Date.UTC(season, date.getUTCMonth(), date.getUTCDate()) > Date.UTC(season, 6, 1)) age--
  return age
}

function platoonOps(stat: Record<string, unknown> | undefined) {
  if (!stat) return null
  const pa = statNumber(stat, 'plateAppearances')
  const ab = statNumber(stat, 'atBats')
  const bb = statNumber(stat, 'baseOnBalls')
  const hbp = statNumber(stat, 'hitByPitch')
  const sf = statNumber(stat, 'sacFlies')
  if (pa <= 0 || ab <= 0 || ab + bb + hbp + sf <= 0) return null
  const hits = statNumber(stat, 'hits')
  const totalBases = hits + statNumber(stat, 'doubles') + 2 * statNumber(stat, 'triples') + 3 * statNumber(stat, 'homeRuns')
  return (hits + bb + hbp) / (ab + bb + hbp + sf) + totalBases / ab
}

const PITCH_FAMILIES: Record<string, 'FB' | 'BR' | 'OS'> = {
  FF: 'FB', SI: 'FB', FC: 'FB',
  SL: 'BR', CU: 'BR', ST: 'BR', SV: 'BR', KN: 'BR',
  CH: 'OS', FS: 'OS', FO: 'OS', SC: 'OS',
}

export async function buildMlbData(): Promise<MlbAdapterData> {
  const sourceInfo = readJson<{ start: number; latest: number }>(`${MLB}sources.json`)
  const people = new Map(readJson<{ people: Person[] }>(`${MLB}people.json`).people.map(person => [person.id, person]))
  const seasons: MlbHitterSeason[] = []
  const players = new Map<number, MlbPlayerInfo>()
  const teams: MlbAdapterData['teams'] = {}

  for (let season = sourceInfo.start; season <= sourceInfo.latest; season++) {
    const directory = `${MLB}${season}/`
    const hitting = readJson<{ splits: StatsRow[] }>(`${directory}hitting.json`).splits
    const home = groupByPlayer(readJson<{ splits: StatsRow[] }>(`${directory}home.json`).splits)
    const away = groupByPlayer(readJson<{ splits: StatsRow[] }>(`${directory}away.json`).splits)
    const left = groupByPlayer(readJson<{ splits: StatsRow[] }>(`${directory}vl.json`).splits)
    const right = groupByPlayer(readJson<{ splits: StatsRow[] }>(`${directory}vr.json`).splits)
    const fielding = groupByPlayer(readJson<{ splits: StatsRow[] }>(`${directory}fielding.json`).splits)
    const custom = new Map(readJson<SourceRow[]>(`${directory}custom.json`).map(row => [Number(row.player_id), row]))
    const pitch = new Map<number, SourceRow[]>()
    for (const row of readJson<SourceRow[]>(`${directory}pitch.json`)) {
      const playerId = Number(row.player_id)
      const rows = pitch.get(playerId) ?? []
      rows.push(row)
      pitch.set(playerId, rows)
    }
    const schedule = readJson<{ dates: { games: ScheduleGame[] }[] }>(`${directory}schedule.json`)
    const teamGames = new Map<number, number>()
    const completed = new Set<string>()
    for (const date of schedule.dates) {
      for (const game of date.games) {
        for (const side of ['home', 'away'] as const) {
          const team = game.teams[side].team
          teams[String(team.id)] ??= { abbr: TEAM_ABBR[team.id] ?? String(team.id), name: team.name }
        }
        if (game.gameType !== 'R' || game.status.codedGameState !== 'F') continue
        for (const side of ['home', 'away'] as const) {
          const teamId = game.teams[side].team.id
          const key = `${teamId}:${game.gamePk}`
          if (completed.has(key)) continue
          completed.add(key)
          teamGames.set(teamId, (teamGames.get(teamId) ?? 0) + 1)
        }
      }
    }

    const official = new Map<number, NonNullable<ReturnType<typeof selectStat>>>()
    const originalBats = new Map<number, Counts>()
    const eventRates = emptyComponents()
    let totalPa = 0
    for (const [playerId, rows] of groupByPlayer(hitting)) {
      const selected = selectStat(rows)!
      official.set(playerId, selected)
      const b = battingCounts(selected.stat, custom.get(playerId))
      originalBats.set(playerId, b)
      const playerComponents = components(b)
      addComponents(eventRates, playerComponents)
      totalPa += b.pa ?? 0
      if (selected.teamId && !teams[String(selected.teamId)]) {
        const name = rows.find(row => row.team?.id === selected.teamId)?.team?.name ?? String(selected.teamId)
        teams[String(selected.teamId)] = { abbr: TEAM_ABBR[selected.teamId] ?? String(selected.teamId), name }
      }
    }
    for (const key of Object.keys(eventRates) as (keyof typeof eventRates)[]) eventRates[key] /= Math.max(1, totalPa)
    const parkRows = readJson<SourceRow[]>(`${directory}park.json`).map(row => ({
      teamId: Number(row.main_team_id),
      n_pa: Number(row.n_pa),
      index_1b: Number(row.index_1b),
      index_2b: Number(row.index_2b),
      index_3b: Number(row.index_3b),
      index_hr: Number(row.index_hr),
      index_bb: Number(row.index_bb),
      index_so: Number(row.index_so),
    }))
    const factors = buildMlbParkFactors(parkRows, eventRates)
    const adjusted = new Map<number, { b: Counts; coverage: HitterSeason['parkCoverage']; reason?: string; teams: number[]; roles: Role[] }>()

    for (const [playerId, selected] of official) {
      const original = originalBats.get(playerId)!
      const officialPa = original.pa ?? 0
      const playerFielding = fielding.get(playerId)
      const roles = fieldingRoles(playerFielding)
      const detailedTeams = (playerFielding ?? []).filter(row => (row.numTeams ?? 1) === 1 && row.team?.id).map(row => row.team!.id)
      const playerTeams = [...new Set([...detailedTeams, selected.teamId].filter(teamId => teamId > 0))]
      const homeRows = home.get(playerId)
      const awayRows = away.get(playerId)
      let coverage: HitterSeason['parkCoverage'] = 'full'
      let reason: string | undefined
      let adjustedComponents = components(original)
      if (!homeRows?.length && !awayRows?.length) {
        coverage = 'none'
        reason = 'Missing home/away splits; retained unadjusted counts.'
      } else if (selected.numTeams > 1 && (selectStat(homeRows)?.aggregate || selectStat(awayRows)?.aggregate)) {
        coverage = 'partial'
        reason = 'Multi-team home/away split is aggregate-only; retained unadjusted counts.'
      } else {
        const adjustForTeam = (teamId: number, homeSplit: ReturnType<typeof selectStat>, awaySplit: ReturnType<typeof selectStat>) => {
          const factor = factors.get(teamId)
          if (!factor) return null
          return adjustHomeAwayEvents(splitComponents(homeSplit), splitComponents(awaySplit), factor) as ReturnType<typeof emptyComponents>
        }
        if (selected.numTeams > 1) {
          const teamIds = [...new Set([...(homeRows ?? []), ...(awayRows ?? [])].filter(row => (row.numTeams ?? 1) === 1).map(row => row.team?.id ?? 0).filter(Boolean))]
          const combined = emptyComponents()
          let complete = teamIds.length > 0
          for (const teamId of teamIds) {
            const teamAdjusted = adjustForTeam(
              teamId,
              selectStat((homeRows ?? []).filter(row => row.team?.id === teamId && (row.numTeams ?? 1) === 1)),
              selectStat((awayRows ?? []).filter(row => row.team?.id === teamId && (row.numTeams ?? 1) === 1)),
            )
            if (!teamAdjusted) complete = false
            else addComponents(combined, teamAdjusted)
          }
          const splitPa = teamIds.reduce((sum, teamId) => sum +
            (selectStat((homeRows ?? []).filter(row => row.team?.id === teamId))?.stat.plateAppearances as number ?? 0) +
            (selectStat((awayRows ?? []).filter(row => row.team?.id === teamId))?.stat.plateAppearances as number ?? 0), 0)
          if (!complete || splitPa !== officialPa) {
            coverage = 'partial'
            reason = 'Incomplete team-specific park coverage; retained unadjusted counts.'
          } else adjustedComponents = combined
        } else {
          const selectedHome = selectStat(homeRows)
          const selectedAway = selectStat(awayRows)
          const splitPa = splitComponents(selectedHome).pa + splitComponents(selectedAway).pa
          const teamAdjusted = adjustForTeam(selected.teamId, selectedHome, selectedAway)
          if (splitPa !== officialPa) {
            coverage = 'partial'
            reason = 'Home/away PA does not reconcile with official season PA; retained unadjusted counts.'
          } else if (!teamAdjusted) {
            coverage = 'partial'
            reason = 'Missing team park factor; retained unadjusted counts.'
          } else adjustedComponents = teamAdjusted
        }
      }
      adjusted.set(playerId, {
        b: replaceComponents(original, officialPa, adjustedComponents),
        coverage,
        ...(reason ? { reason } : {}),
        teams: playerTeams,
        roles,
      })
    }

    const pseudoPlayers: SeasonRow[] = [...official].map(([playerId, selected]) => {
      const row = adjusted.get(playerId)!
      return {
        id: playerId,
        t: selected.teamId,
        pos: selected.position ?? 'DH',
        b: row.b,
        r: {
          sb: statNumber(selected.stat, 'stolenBases'),
          cs: statNumber(selected.stat, 'caughtStealing'),
        },
      }
    })
    const pseudo: SeasonFile = {
      season,
      games: Object.fromEntries(teamGames),
      players: pseudoPlayers,
    }
    const league = buildLeague(pseudo, () => 'MLB')

    for (const row of pseudoPlayers) {
      const playerId = row.id
      const selected = official.get(playerId)!
      const person = people.get(playerId)
      const bats = person?.batSide?.code
      if (bats !== 'L' && bats !== 'R' && bats !== 'S') continue
      const adjustedRow = adjusted.get(playerId)!
      const b = row.b!
      const pa = originalBats.get(playerId)!.pa ?? 0
      const bat = batValues(b, league, 'MLB')
      const run = runValues(b, row.r, league)
      const values: MlbHitterSeason['values'] = {}
      const distributions: MlbHitterSeason['distributions'] = {}
      const customRow = custom.get(playerId)
      const battedBall = finite(customRow?.batted_ball) ?? 0
      const inZoneSwing = finite(customRow?.in_zone_swing) ?? 0
      const outZoneSwing = finite(customRow?.out_zone_swing) ?? 0
      const inZoneMiss = finite(customRow?.in_zone_swing_miss) ?? 0
      const outZoneMiss = finite(customRow?.out_zone_swing_miss) ?? 0
      const swings = inZoneSwing + outZoneSwing
      const onFirst = (b.h ?? 0) - (b.d ?? 0) - (b.t ?? 0) - (b.hr ?? 0) + (b.bb ?? 0) + (b.hbp ?? 0) - (b.ibb ?? 0)
      const attempts = (row.r?.sb ?? 0) + (row.r?.cs ?? 0)
      addValue(values, 'woba', bat.woba, b.pa ?? 0)
      addValue(values, 'wobacon', bat.wobacon, (b.ab ?? 0) - (b.so ?? 0) + (b.sf ?? 0))
      addValue(values, 'iso', bat.iso, b.ab ?? 0)
      addValue(values, 'hrRate', bat.hrp, b.pa ?? 0, b.hr)
      addValue(values, 'xbhRate', bat.xbhp, b.pa ?? 0, (b.d ?? 0) + (b.t ?? 0) + (b.hr ?? 0))
      addValue(values, 'chase', bat.chasep, finite(customRow?.out_zone) ?? 0, outZoneSwing)
      addValue(values, 'zSwing', bat.zswingp, finite(customRow?.in_zone) ?? 0, inZoneSwing)
      addValue(values, 'swing', bat.swingp, finite(customRow?.pitch_count) ?? 0, swings)
      addValue(values, 'whiff', bat.whiffp, swings, inZoneMiss + outZoneMiss)
      addValue(values, 'zContact', bat.zcontactp, inZoneSwing, inZoneSwing - inZoneMiss)
      addValue(values, 'oContact', bat.ocontactp, outZoneSwing, outZoneSwing - outZoneMiss)
      addValue(values, 'bbRate', bat.bbp, b.pa ?? 0, b.bb)
      addValue(values, 'kRate', bat.kp, b.pa ?? 0, b.so)
      addValue(values, 'ev', finite(customRow?.exit_velocity_avg) !== null ? finite(customRow?.exit_velocity_avg)! * 1.609344 : null, battedBall)
      addValue(values, 'la', finite(customRow?.launch_angle_avg), battedBall)
      addValue(values, 'hardHit', finite(customRow?.hard_hit_percent) !== null ? finite(customRow?.hard_hit_percent)! / 100 : null, battedBall,
        finite(customRow?.hard_hit_percent) !== null ? finite(customRow?.hard_hit_percent)! * battedBall / 100 : undefined)
      addValue(values, 'barrel', finite(customRow?.barrel_batted_rate) !== null ? finite(customRow?.barrel_batted_rate)! / 100 : null, battedBall,
        finite(customRow?.barrel_batted_rate) !== null ? finite(customRow?.barrel_batted_rate)! * battedBall / 100 : undefined)
      addValue(values, 'batSpeed', finite(customRow?.avg_swing_speed) !== null ? finite(customRow?.avg_swing_speed)! * 1.609344 : null, swings)
      const spray = ['pull_percent', 'straightaway_percent', 'opposite_percent'].map(key => (finite(customRow?.[key]) ?? 0) * battedBall / 100)
      if (spray.reduce((sum, count) => sum + count, 0) > 0) distributions.sprayDistribution = { counts: spray }
      addValue(values, 'goAo', bat.goao, (b.go ?? 0) + (b.ao ?? 0))

      const families = {
        FB: { pitches: 0, runValue: 0, slgPa: 0, paSlg: 0 },
        BR: { pitches: 0, runValue: 0, slgPa: 0, paSlg: 0 },
        OS: { pitches: 0, runValue: 0, slgPa: 0, paSlg: 0 },
      }
      for (const pitchRow of pitch.get(playerId) ?? []) {
        const family = PITCH_FAMILIES[String(pitchRow.pitch_type)]
        if (!family) continue
        const pitches = finite(pitchRow.pitches) ?? 0
        const familyPa = finite(pitchRow.pa) ?? 0
        const slg = finite(pitchRow.slg)
        families[family].pitches += pitches
        families[family].runValue += finite(pitchRow.run_value) ?? 0
        if (slg !== null) {
          families[family].slgPa += familyPa
          families[family].paSlg += familyPa * slg
        }
      }
      for (const [family, rvKey, slgKey] of [['FB', 'fbRv100', 'fbSlg'], ['BR', 'brRv100', 'brSlg'], ['OS', 'osRv100', 'osSlg']] as const) {
        const group = families[family]
        addValue(values, rvKey, group.pitches > 0 ? group.runValue * 100 / group.pitches : null, group.pitches)
        addValue(values, slgKey, group.slgPa > 0 ? group.paSlg / group.slgPa : null, group.slgPa)
      }
      const pitchMix = [families.FB.pitches, families.BR.pitches, families.OS.pitches]
      if (pitchMix.reduce((sum, count) => sum + count, 0) > 0) distributions.pitchMixDistribution = { counts: pitchMix }

      const leftStat = selectStat(left.get(playerId))?.stat
      const rightStat = selectStat(right.get(playerId))?.stat
      const leftOps = platoonOps(leftStat)
      const rightOps = platoonOps(rightStat)
      const leftPa = leftStat ? statNumber(leftStat, 'plateAppearances') : 0
      const rightPa = rightStat ? statNumber(rightStat, 'plateAppearances') : 0
      addValue(values, 'vsLeftOps', leftOps, leftPa)
      addValue(values, 'vsRightOps', rightOps, rightPa)
      const splitPa = Math.min(leftPa, rightPa)
      addValue(values, 'platoonOpsGap', leftOps !== null && rightOps !== null ? leftOps - rightOps : null, splitPa)
      addValue(values, 'platoonKGap', leftPa > 0 && rightPa > 0 ? statNumber(leftStat!, 'strikeOuts') / leftPa - statNumber(rightStat!, 'strikeOuts') / rightPa : null, splitPa)
      addValue(values, 'platoonBbGap', leftPa > 0 && rightPa > 0 ? statNumber(leftStat!, 'baseOnBalls') / leftPa - statNumber(rightStat!, 'baseOnBalls') / rightPa : null, splitPa)

      const roles = adjustedRow.roles
      const innings = roles.reduce((sum, role) => sum + role.innings, 0)
      const games = Math.max(0, ...adjustedRow.teams.map(teamId => teamGames.get(teamId) ?? 0))
      const oaa = finite(customRow?.n_outs_above_average)
      addValue(values, 'defensiveValue', oaa !== null && innings > 0 ? oaa / (innings / 900) : null, innings)
      addValue(values, 'defensiveWorkload', games > 0 ? innings / (games * 9) : null, innings)
      addValue(values, 'sbAttemptRate', attempts <= onFirst ? run.attp : null, onFirst, attempts)
      addValue(values, 'sbSuccess', run.sbp, attempts, row.r?.sb)
      addValue(values, 'wsbPerOpportunity', onFirst > 0 ? (run.wsb ?? 0) / onFirst : null, onFirst)
      addValue(values, 'sprint', finite(customRow?.sprint_speed) !== null ? finite(customRow?.sprint_speed)! * 1.09728 : null, pa)
      addValue(values, 'triplesRate', b.pa ? (b.t ?? 0) / b.pa : null, b.pa ?? 0, b.t)
      const age = statNumber(selected.stat, 'age') || seasonalAge(person?.birthDate, season)
      const height = heightCm(person?.height)
      const weight = person?.weight !== undefined ? person.weight * 0.45359237 : null
      addValue(values, 'age', age, 1)
      addValue(values, 'paPerTeamGame', games > 0 ? pa / games : null, pa)
      addValue(values, 'height', height, 1)
      addValue(values, 'weight', weight, 1)

      seasons.push({
        league: 'MLB',
        playerId,
        season,
        teamId: selected.teamId,
        teams: adjustedRow.teams,
        teamGames: games,
        bats,
        age,
        height,
        weight,
        pa,
        roles,
        values,
        distributions,
        parkCoverage: adjustedRow.coverage,
        ...(adjustedRow.reason ? { parkCoverageReason: adjustedRow.reason } : {}),
      })

      if (pa > 0 && !(roles.length > 0 && roles.every(role => role.position === 'P'))) {
        const primary = [...roles].sort((a, b) => b.innings - a.innings || b.games - a.games)[0]?.position ?? selected.position ?? 'DH'
        const existing = players.get(playerId)
        const location = [person?.birthCity, person?.birthStateProvince, person?.birthCountry].filter(Boolean).join(', ')
        players.set(playerId, {
          id: playerId,
          n: person?.fullName ?? hitting.find(row => row.player.id === playerId)!.player.fullName,
          ...(person?.lastName ? { fam: person.lastName } : {}),
          src: 'official',
          b: bats,
          ...(person?.pitchHand?.code ? { t: person.pitchHand.code as 'L' | 'R' } : {}),
          ...(person?.birthDate ? { born: person.birthDate } : {}),
          ...(height !== null ? { ht: Math.round(height) } : {}),
          ...(weight !== null ? { wt: Math.round(weight) } : {}),
          ...(location ? { from: location } : {}),
          ...(person?.primaryNumber ? { no: person.primaryNumber } : {}),
          s: [...(existing?.s ?? []), [season, selected.teamId, primary, pa, 0]],
        })
      }
    }
  }

  return {
    seasons,
    players: [...players.values()].map(player => ({ ...player, s: player.s.sort((a, b) => a[0] - b[0]) })).sort((a, b) => a.n.localeCompare(b.n)),
    teams,
  }
}

export async function buildMlbSeasons(): Promise<MlbHitterSeason[]> {
  return (await buildMlbData()).seasons
}
