import { parse } from 'csv-parse/sync'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { ROOT, writeJson } from './lib.mjs'

export const MLB_DIR = join(ROOT, '.cache', 'mlb')

export const SELECTIONS = [
  'pa', 'pitch_count', 'z_swing_percent', 'oz_swing_percent',
  'iz_contact_percent', 'oz_contact_percent', 'in_zone', 'out_zone',
  'in_zone_swing', 'out_zone_swing', 'in_zone_swing_miss',
  'out_zone_swing_miss', 'whiff_percent', 'swing_percent',
  'pull_percent', 'straightaway_percent', 'opposite_percent', 'batted_ball',
  'exit_velocity_avg', 'launch_angle_avg', 'hard_hit_percent',
  'barrel_batted_rate', 'avg_swing_speed', 'sprint_speed',
  'n_outs_above_average', 'b_total_swinging_strike',
].join(',')

export function parseSavantCsv(text, required = []) {
  const rows = parse(text, { columns: true, bom: true, skip_empty_lines: true, relax_column_count: true })
  if (!rows.length) throw new Error('Savant CSV contains no player rows')
  for (const column of required) {
    if (!(column in rows[0])) throw new Error(`Savant CSV is missing ${column}`)
  }
  return rows
}

export function parsePitchCsv(text, year) {
  const required = ['player_id', 'pitch_type', 'pitches', 'run_value', 'pa', 'slg']
  if (year === 2015 || year === 2016) {
    const rows = parse(text, { bom: true, skip_empty_lines: true, relax_column_count: true })
    if (rows.length === 1) {
      for (const column of required) {
        if (!rows[0].includes(column)) throw new Error(`Savant CSV is missing ${column}`)
      }
      return []
    }
  }
  return parseSavantCsv(text, required)
}

export function parseParkFactors(html) {
  const match = html.match(/var\s+data\s*=\s*(\[[\s\S]*?\]);/)
  if (!match) throw new Error('Could not locate park-factor data')
  const rows = JSON.parse(match[1])
  if (!rows.length || !rows[0].main_team_id || !rows[0].index_woba) {
    throw new Error('Park-factor data has an unexpected schema')
  }
  return rows
}

export async function checkedFetch(url, kind, attempt = 1) {
  try {
    const response = await fetch(url, { headers: { 'User-Agent': 'npb-explorer' } })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const text = await response.text()
    if (kind === 'json') return JSON.parse(text)
    if (kind !== 'html' && /^\s*<(?:!doctype|html)/i.test(text)) throw new Error('received HTML instead of CSV')
    return text
  } catch (error) {
    if (attempt === 5) throw new Error(`${url}: ${error.message}`)
    await new Promise(resolve => setTimeout(resolve, attempt * 1500))
    return checkedFetch(url, kind, attempt + 1)
  }
}

export function statsUrl(year, group = 'hitting', sitCode) {
  const stats = sitCode ? 'statSplits' : 'season'
  const split = sitCode ? `&sitCodes=${sitCode}` : ''
  return `https://statsapi.mlb.com/api/v1/stats?stats=${stats}&group=${group}&season=${year}${split}&playerPool=all&sportIds=1`
}

export function scheduleUrl(year) {
  return `https://statsapi.mlb.com/api/v1/schedule?sportId=1&season=${year}&gameType=R`
}

export function customUrl(year) {
  return `https://baseballsavant.mlb.com/leaderboard/custom?year=${year}&type=batter&filter=&min=0&selections=${SELECTIONS}&chart=false&x=pa&y=pa&r=no&csv=true`
}

export function pitchUrl(year) {
  return `https://baseballsavant.mlb.com/leaderboard/pitch-arsenal-stats?type=batter&year=${year}&min=0&csv=true`
}

export function parkUrl(year) {
  return `https://baseballsavant.mlb.com/leaderboard/statcast-park-factors?type=year&year=${year}&batSide=&stat=index_wOBA&condition=All&rolling=3&sort=12&sortDir=desc`
}

export function peopleUrl(ids) {
  return `https://statsapi.mlb.com/api/v1/people?personIds=${ids.join(',')}`
}

export async function fetchStats(url) {
  const splits = []
  let offset = 0
  let totalSplits = 0
  do {
    const page = await checkedFetch(`${url}&limit=1000&offset=${offset}`, 'json')
    if (!Array.isArray(page.stats) || !page.stats.length) {
      throw new Error(`${url}: Stats response is missing stats`)
    }
    if (!page.stats.every(stat => Array.isArray(stat.splits))) {
      throw new Error(`${url}: Stats page is missing splits`)
    }
    splits.push(...page.stats.flatMap(stat => stat.splits))
    totalSplits = Math.max(...page.stats.map(stat => stat.totalSplits ?? stat.splits.length))
    offset += 1000
  } while (offset < totalSplits)
  return { splits }
}

export function writeSource(year, name, data) {
  const dir = join(MLB_DIR, String(year))
  mkdirSync(dir, { recursive: true })
  writeJson(join(dir, `${name}.json`), data)
}
