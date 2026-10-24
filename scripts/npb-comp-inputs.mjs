import { PARK_COMPONENTS, buildNpbParkFactors } from '../src/lib/comps/parks.ts'
import { REGULAR, TEAMS, id, listCsv, num, readCsv } from './lib.mjs'

const newCounts = () => ({
  pa: 0,
  singles: 0,
  doubles: 0,
  triples: 0,
  homeRuns: 0,
  walks: 0,
  strikeouts: 0,
})

const newParkSplit = () => ({
  pa: 0,
  events: Object.fromEntries(PARK_COMPONENTS.map(key => [key, 0])),
})

function addBatting(counts, row) {
  const stat = key => num(row['batting_' + key])
  counts.pa += stat('PA')
  counts.singles += stat('H') - stat('2B') - stat('3B') - stat('HR')
  counts.doubles += stat('2B')
  counts.triples += stat('3B')
  counts.homeRuns += stat('HR')
  counts.walks += stat('BB')
  counts.strikeouts += stat('SO')
}

function addToPark(split, counts) {
  split.pa += counts.pa
  for (const key of PARK_COMPONENTS) split.events[key] += counts[key]
}

export async function buildNpbCompInputs() {
  const games = new Map()
  for (const file of listCsv('pbp')) {
    for await (const row of readCsv(file)) {
      if (!REGULAR.has(id(row.game_type_id))) continue
      const home = id(row.home_team_id), away = id(row.away_team_id)
      if (!TEAMS[home] || !TEAMS[away]) continue
      const gid = id(row.game_id)
      if (!games.has(gid)) games.set(gid, { season: Number(row.season), home, away, teams: new Map() })
    }
  }

  const splits = new Map()
  for (const file of listCsv('game_stats')) {
    for await (const row of readCsv(file)) {
      const game = games.get(id(row.game_id))
      const team = id(row.team_id), playerId = id(row.player_id)
      if (!game || !num(row.batting_G) || !playerId) continue
      if (team !== game.home && team !== game.away) continue

      let counts = game.teams.get(team)
      if (!counts) game.teams.set(team, (counts = newCounts()))
      addBatting(counts, row)

      const key = `${row.season}:${playerId}`
      let split = splits.get(key)
      if (!split) splits.set(key, (split = { home: newCounts(), away: newCounts() }))
      addBatting(split[team === game.home ? 'home' : 'away'], row)
    }
  }

  const parkTotals = new Map()
  for (const game of games.values()) {
    for (const side of ['home', 'away']) {
      const teamId = Number(game[side])
      const key = `${game.season}:${teamId}`
      let total = parkTotals.get(key)
      if (!total) {
        total = { season: game.season, teamId, home: newParkSplit(), away: newParkSplit() }
        parkTotals.set(key, total)
      }
      for (const counts of game.teams.values()) addToPark(total[side], counts)
    }
  }

  const factors = new Map()
  const totals = [...parkTotals.values()]
  const seasons = [...new Set(totals.map(total => total.season))].sort((a, b) => a - b)
  for (const season of seasons) {
    for (const [teamId, componentFactors] of buildNpbParkFactors(totals, season)) {
      factors.set(`${season}:${teamId}`, componentFactors)
    }
  }
  return { splits, factors }
}
