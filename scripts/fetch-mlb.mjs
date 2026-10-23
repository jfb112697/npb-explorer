import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeJson } from './lib.mjs'
import {
  MLB_DIR,
  checkedFetch,
  customUrl,
  fetchStats,
  parkUrl,
  parseParkFactors,
  parsePitchCsv,
  parseSavantCsv,
  peopleUrl,
  pitchUrl,
  scheduleUrl,
  statsUrl,
  writeSource,
} from './mlb-sources.mjs'

const START = 2015
const END = Number(process.env.MLB_COMP_SEASON ?? new Date().getFullYear())
const CURRENT_YEAR = new Date().getFullYear()
const SOURCES = ['hitting', 'vl', 'vr', 'home', 'away', 'fielding', 'schedule', 'custom', 'pitch', 'park']
const SIT_CODES = { vl: 'vl', vr: 'vr', home: 'h', away: 'a' }

async function fetchSeason(year) {
  console.log(`${year}: hitting`)
  const hitting = await fetchStats(statsUrl(year))
  if (!hitting.splits.length) {
    if (year === CURRENT_YEAR) {
      console.log(`${year}: no regular-season hitting rows; skipping`)
      return false
    }
    throw new Error(`${year}: historical season has no hitting rows`)
  }
  writeSource(year, 'hitting', hitting)

  for (const name of ['vl', 'vr', 'home', 'away']) {
    console.log(`${year}: ${name}`)
    writeSource(year, name, await fetchStats(statsUrl(year, 'hitting', SIT_CODES[name])))
  }

  console.log(`${year}: fielding`)
  writeSource(year, 'fielding', await fetchStats(statsUrl(year, 'fielding')))

  console.log(`${year}: schedule`)
  writeSource(year, 'schedule', await checkedFetch(scheduleUrl(year), 'json'))

  console.log(`${year}: custom`)
  const custom = parseSavantCsv(await checkedFetch(customUrl(year), 'csv'), ['player_id', 'year', 'pa', 'pitch_count'])
  writeSource(year, 'custom', custom)

  console.log(`${year}: pitch`)
  const pitch = parsePitchCsv(await checkedFetch(pitchUrl(year), 'csv'), year)
  writeSource(year, 'pitch', pitch)

  console.log(`${year}: park`)
  const park = parseParkFactors(await checkedFetch(parkUrl(year), 'html'))
  writeSource(year, 'park', park)
  return true
}

async function fetchPeople(latest) {
  const ids = new Set()
  for (let year = START; year <= latest; year++) {
    const file = join(MLB_DIR, String(year), 'hitting.json')
    if (!existsSync(file)) continue
    const hitting = JSON.parse(readFileSync(file, 'utf8'))
    for (const split of hitting.splits) {
      if (split.player?.id != null) ids.add(split.player.id)
    }
  }

  const allIds = [...ids].sort((a, b) => a - b)
  const people = []
  for (let offset = 0; offset < allIds.length; offset += 100) {
    const chunk = allIds.slice(offset, offset + 100)
    console.log(`people: ${offset + chunk.length}/${allIds.length}`)
    const response = await checkedFetch(peopleUrl(chunk), 'json')
    if (!Array.isArray(response.people)) throw new Error('People response is missing people')
    people.push(...response.people)
  }
  writeJson(join(MLB_DIR, 'people.json'), { generated: new Date().toISOString(), people })
}

let latest = 0
for (let year = START; year <= END; year++) {
  const complete = SOURCES.every(name => existsSync(join(MLB_DIR, String(year), `${name}.json`)))
  if (year < END && complete) {
    console.log(`${year}: cached`)
    latest = year
    continue
  }
  if (await fetchSeason(year)) latest = year
}
if (!latest) throw new Error('No nonempty MLB seasons available')
await fetchPeople(latest)
writeJson(join(MLB_DIR, 'sources.json'), { generated: new Date().toISOString(), start: START, end: END, latest })
