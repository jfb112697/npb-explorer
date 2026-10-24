/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { batValues, buildLeague, fldValues, runValues } from '../stats.ts'
import type {
  Counts,
  Line,
  Meta,
  PlayerDetail,
  PlayerInfo,
  SeasonFile,
} from '../types.ts'
import { adjustHomeAwayEvents } from './parks.ts'
import type { ParkFactors } from './parks.ts'
import type { FeatureKey, HitterSeason, RawValue, Role } from './types.ts'

interface PlayerSplit {
  pa: number
  singles: number
  doubles: number
  triples: number
  homeRuns: number
  walks: number
  strikeouts: number
}

export interface NpbCompInputs {
  splits: Map<string, { home: PlayerSplit; away: PlayerSplit }>
  factors: Map<string, ParkFactors>
}

export interface NpbHitterSeason extends HitterSeason {
  parkCoverageReason?: string
}

const DATA = fileURLToPath(new URL('../../../public/data/', import.meta.url))
const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T
const number = (value: number | null | undefined) => value != null && Number.isFinite(value) ? value : null

function addValue(
  values: Partial<Record<FeatureKey, RawValue>>,
  key: FeatureKey,
  value: number | null | undefined,
  n: number,
  x?: number,
) {
  const clean = number(value)
  if (clean === null || !Number.isFinite(n) || n <= 0) return
  values[key] = { value: clean, n, ...(x !== undefined ? { x } : {}) }
}

function seasonalAge(born: string | undefined, season: number) {
  if (!born) return null
  const date = new Date(`${born}T00:00:00Z`)
  if (!Number.isFinite(date.getTime())) return null
  let age = season - date.getUTCFullYear()
  const birthday = Date.UTC(season, date.getUTCMonth(), date.getUTCDate())
  if (birthday > Date.UTC(season, 6, 1)) age--
  return age
}

function lineOps(line: Line | undefined) {
  if (!line || line.pa <= 0) return null
  const obpDenominator = line.ab + line.bb + line.hbp + line.sf
  if (line.ab <= 0 || obpDenominator <= 0) return null
  const totalBases = line.h + line.d + 2 * line.t + 3 * line.hr
  return (line.h + line.bb + line.hbp) / obpDenominator + totalBases / line.ab
}

function originalComponents(b: Counts): PlayerSplit {
  return {
    pa: b.pa ?? 0,
    singles: (b.h ?? 0) - (b.d ?? 0) - (b.t ?? 0) - (b.hr ?? 0),
    doubles: b.d ?? 0,
    triples: b.t ?? 0,
    homeRuns: b.hr ?? 0,
    walks: b.bb ?? 0,
    strikeouts: b.so ?? 0,
  }
}

export async function buildNpbSeasons(inputs: NpbCompInputs): Promise<NpbHitterSeason[]> {
  const players = readJson<PlayerInfo[]>(`${DATA}players.json`)
  const meta = readJson<Meta>(`${DATA}meta.json`)
  const playerInfo = new Map(players.map(player => [player.id, player]))
  const result: NpbHitterSeason[] = []

  for (const season of meta.seasons) {
    const file = readJson<SeasonFile>(`${DATA}s/${season}.json`)
    const details = new Map<number, PlayerDetail>()
    const officialPa = new Map<number, number>()
    const adjusted = new Map<number, { b: Counts; coverage: HitterSeason['parkCoverage']; reason?: string }>()

    for (const row of file.players) {
      if (!row.b) continue
      const info = playerInfo.get(row.id)
      if (!info) throw new Error(`NPB player metadata missing for ${row.id}.`)
      if (!details.has(row.id)) details.set(row.id, readJson<PlayerDetail>(`${DATA}p/${row.id}.json`))
      const pa = info.s.find(tuple => tuple[0] === season)?.[3] ?? row.b.pa ?? 0
      officialPa.set(row.id, pa)
      const split = inputs.splits.get(`${season}:${row.id}`)
      const teams = row.ts ?? [row.t]
      const factor = inputs.factors.get(`${season}:${row.t}`)
      let coverage: HitterSeason['parkCoverage'] = 'full'
      let reason: string | undefined
      let components = originalComponents(row.b)
      if (!split) {
        coverage = 'partial'
        reason = 'Missing home/away split; retained unadjusted counts.'
      } else if (split.home.pa + split.away.pa !== pa) {
        coverage = 'partial'
        reason = 'Home/away PA does not reconcile with official season PA; retained unadjusted counts.'
      } else if (!factor) {
        coverage = 'partial'
        reason = 'Missing team park factor; retained unadjusted counts.'
      } else if (teams.length > 1) {
        coverage = 'partial'
        reason = 'Multi-team home/away split is aggregate-only; retained unadjusted counts.'
      } else {
        components = adjustHomeAwayEvents(split.home, split.away, factor) as PlayerSplit
      }
      const b: Counts = { ...row.b, pa }
      b.d = components.doubles
      b.t = components.triples
      b.hr = components.homeRuns
      b.bb = components.walks
      b.so = components.strikeouts
      b.h = components.singles + components.doubles + components.triples + components.homeRuns
      b.ab = (row.b.ab ?? 0) + b.h - (row.b.h ?? 0) + b.so - (row.b.so ?? 0)
      b.pa = pa + b.h - (row.b.h ?? 0) + b.bb - (row.b.bb ?? 0) + b.so - (row.b.so ?? 0)
      adjusted.set(row.id, { b, coverage, ...(reason ? { reason } : {}) })
    }

    const pseudo: SeasonFile = {
      ...file,
      players: file.players.map(row => adjusted.has(row.id) ? { ...row, b: adjusted.get(row.id)!.b } : row),
    }
    const league = buildLeague(pseudo, team => meta.teams[String(team)]?.league ?? 'CL')

    for (const row of pseudo.players) {
      if (!row.b || !officialPa.has(row.id)) continue
      const info = playerInfo.get(row.id)!
      if (!info.b) continue
      const pa = officialPa.get(row.id)!
      const b = row.b
      const bat = batValues(b, league, meta.teams[String(row.t)]?.league ?? 'CL', row.tr)
      const run = runValues(b, row.r, league)
      const values: NpbHitterSeason['values'] = {}
      const distributions: NpbHitterSeason['distributions'] = {}
      const contact = (b.ab ?? 0) - (b.so ?? 0) + (b.sf ?? 0)
      const pitches = b.n ?? 0
      const outside = pitches - (b.z ?? 0)
      const swings = b.sw ?? 0
      const onFirst = (b.h ?? 0) - (b.d ?? 0) - (b.t ?? 0) - (b.hr ?? 0) + (b.bb ?? 0) + (b.hbp ?? 0) - (b.ibb ?? 0)
      const attempts = (row.r?.sb ?? 0) + (row.r?.cs ?? 0)
      addValue(values, 'woba', bat.woba, b.pa ?? 0)
      addValue(values, 'wobacon', bat.wobacon, contact)
      addValue(values, 'iso', bat.iso, b.ab ?? 0)
      addValue(values, 'hrRate', bat.hrp, b.pa ?? 0, b.hr)
      addValue(values, 'xbhRate', bat.xbhp, b.pa ?? 0, (b.d ?? 0) + (b.t ?? 0) + (b.hr ?? 0))
      addValue(values, 'chase', bat.chasep, outside, b.osw)
      addValue(values, 'zSwing', bat.zswingp, b.z ?? 0, b.zsw)
      addValue(values, 'swing', bat.swingp, pitches, swings)
      addValue(values, 'whiff', bat.whiffp, swings, b.wh)
      addValue(values, 'zContact', bat.zcontactp, b.zsw ?? 0, b.zct)
      addValue(values, 'oContact', bat.ocontactp, b.osw ?? 0, b.oct)
      addValue(values, 'bbRate', bat.bbp, b.pa ?? 0, b.bb)
      addValue(values, 'kRate', bat.kp, b.pa ?? 0, b.so)
      const battedBalls = contact
      addValue(values, 'ev', row.tr?.ev, battedBalls)
      addValue(values, 'la', row.tr?.la, battedBalls)
      addValue(values, 'hardHit', row.tr?.hh, battedBalls, row.tr ? row.tr.hh * battedBalls : undefined)
      addValue(values, 'barrel', row.tr?.bar, battedBalls, row.tr ? row.tr.bar * battedBalls : undefined)
      addValue(values, 'batSpeed', row.tr?.sws, swings)
      const spray = [b.pl ?? 0, b.ce ?? 0, b.op ?? 0]
      if (spray.reduce((sum, count) => sum + count, 0) > 0) distributions.sprayDistribution = { counts: spray }
      addValue(values, 'goAo', bat.goao, (b.go ?? 0) + (b.ao ?? 0))

      const detail = details.get(row.id)?.[String(season)]
      const pitchMix: number[] = []
      for (const [family, rvKey, slgKey] of [['FB', 'fbRv100', 'fbSlg'], ['BR', 'brRv100', 'brSlg'], ['OS', 'osRv100', 'osSlg']] as const) {
        const group = detail?.vs?.[family]
        pitchMix.push(group?.n ?? 0)
        addValue(values, rvKey, group && group.n > 0 && group.rv !== undefined ? group.rv * 100 / group.n : null, group?.n ?? 0)
        addValue(values, slgKey, group && group.ab > 0 ? group.tb / group.ab : group && group.pa > 0 ? 0 : null, group?.pa ?? 0)
      }
      if (pitchMix.reduce((sum, count) => sum + count, 0) > 0) distributions.pitchMixDistribution = { counts: pitchMix }

      const left = detail?.sb?.L
      const right = detail?.sb?.R
      const leftOps = lineOps(left)
      const rightOps = lineOps(right)
      addValue(values, 'vsLeftOps', leftOps, left?.pa ?? 0)
      addValue(values, 'vsRightOps', rightOps, right?.pa ?? 0)
      const splitPa = left && right ? Math.min(left.pa, right.pa) : 0
      addValue(values, 'platoonOpsGap', leftOps !== null && rightOps !== null ? leftOps - rightOps : null, splitPa)
      addValue(values, 'platoonKGap', left && right && left.pa > 0 && right.pa > 0 ? left.so / left.pa - right.so / right.pa : null, splitPa)
      addValue(values, 'platoonBbGap', left && right && left.pa > 0 && right.pa > 0 ? left.bb / left.pa - right.bb / right.pa : null, splitPa)

      const roles: Role[] = Object.entries(row.f ?? {}).map(([position, fielding]) => ({
        position,
        innings: (fielding.o ?? 0) / 3,
        games: fielding.g ?? 0,
      }))
      if (row.dh) roles.push({ position: 'DH', innings: 0, games: row.dh })
      const teams = row.ts ?? [row.t]
      const teamGames = Math.max(0, ...teams.map(team => file.games[String(team)] ?? 0))
      const innings = roles.reduce((sum, role) => sum + role.innings, 0)
      const chances = Object.values(row.f ?? {}).reduce((sum, fielding) => sum + (fielding.ch ?? 0), 0)
      const paa = Object.entries(row.f ?? {}).reduce((sum, [position, fielding]) => sum + (fldValues(fielding, position, league).paa ?? 0), 0)
      addValue(values, 'defensiveValue', chances > 0 ? paa / (chances / 100) : null, chances)
      addValue(values, 'defensiveWorkload', teamGames > 0 ? innings / (teamGames * 9) : null, innings)
      addValue(values, 'sbAttemptRate', attempts <= onFirst ? run.attp : null, onFirst, attempts)
      addValue(values, 'sbSuccess', run.sbp, attempts, row.r?.sb)
      addValue(values, 'wsbPerOpportunity', onFirst > 0 ? (run.wsb ?? 0) / onFirst : null, onFirst)
      addValue(values, 'sprint', row.tr?.spr, pa)
      addValue(values, 'triplesRate', b.pa ? (b.t ?? 0) / b.pa : null, b.pa ?? 0, b.t)
      addValue(values, 'age', seasonalAge(info.born, season), 1)
      addValue(values, 'paPerTeamGame', teamGames > 0 ? pa / teamGames : null, pa)
      addValue(values, 'height', info.ht, 1)
      addValue(values, 'weight', info.wt, 1)

      const adjustedInfo = adjusted.get(row.id)!
      result.push({
        league: 'NPB',
        playerId: row.id,
        season,
        teamId: row.t,
        teams,
        teamGames,
        bats: info.b,
        age: seasonalAge(info.born, season),
        height: info.ht ?? null,
        weight: info.wt ?? null,
        pa,
        roles,
        values,
        distributions,
        parkCoverage: adjustedInfo.coverage,
        ...(adjustedInfo.reason ? { parkCoverageReason: adjustedInfo.reason } : {}),
      })
    }
  }
  return result
}
