import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { buildMlbData } from '../src/lib/comps/mlb-adapter.ts'
import { buildNpbSeasons } from '../src/lib/comps/npb-adapter.ts'
import { MODEL_CONFIG } from '../src/lib/comps/config.ts'
import { buildProfiles } from '../src/lib/comps/profiles.ts'
import { fitDistributionScale } from '../src/lib/comps/distance.ts'
import { calibrateCrossLeague } from '../src/lib/comps/rank.ts'
import { buildNpbCompInputs } from './npb-comp-inputs.mjs'
import { ROOT, writeJson } from './lib.mjs'

const OUTPUT = join(ROOT, 'public', 'data', 'comps')
const DISTRIBUTIONS = ['sprayDistribution', 'pitchMixDistribution']
const MAX_ASSET_BYTES = 20 * 1024 * 1024

function writeDataset(name, dataset) {
  const { profiles, ...metadata } = dataset
  const shards = []
  let current = []
  let bytes = 0
  const flush = () => {
    if (!current.length) return
    const shard = `${name}-${shards.length}.json`
    writeJson(join(OUTPUT, shard), { modelVersion: dataset.modelVersion, profiles: current })
    assert(statSync(join(OUTPUT, shard)).size <= MAX_ASSET_BYTES)
    shards.push(shard)
    current = []
    bytes = 0
  }
  for (const profile of profiles) {
    const size = Buffer.byteLength(JSON.stringify(profile)) + 1
    if (current.length && bytes + size > MAX_ASSET_BYTES) flush()
    current.push(profile)
    bytes += size
  }
  flush()
  writeJson(join(OUTPUT, `${name}.json`), { ...metadata, shards })
  return [`${name}.json`, ...shards]
}

function readDataset(name) {
  const index = JSON.parse(readFileSync(join(OUTPUT, `${name}.json`), 'utf8'))
  const parts = index.shards.map(shard => JSON.parse(readFileSync(join(OUTPUT, shard), 'utf8')))
  for (const part of parts) assert.equal(part.modelVersion, index.modelVersion)
  const { shards: _shards, ...metadata } = index
  return { ...metadata, profiles: parts.flatMap(part => part.profiles) }
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]))
  }
  return value
}

function filesUnder(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = join(directory, entry.name)
    return entry.isDirectory() ? filesUnder(path) : [path]
  })
}

function rawInputFiles(npbMeta, mlbSources) {
  const files = [
    join(ROOT, 'public', 'data', 'players.json'),
    join(ROOT, 'public', 'data', 'meta.json'),
    ...filesUnder(join(ROOT, 'public', 'data', 's')),
    ...filesUnder(join(ROOT, 'public', 'data', 'p')),
    ...filesUnder(join(ROOT, '.cache', 'raw', 'pbp')),
    ...filesUnder(join(ROOT, '.cache', 'raw', 'game_stats')),
    join(ROOT, '.cache', 'mlb', 'people.json'),
    join(ROOT, '.cache', 'mlb', 'sources.json'),
  ]
  for (let season = mlbSources.start; season <= mlbSources.latest; season++) {
    for (const name of ['hitting', 'vl', 'vr', 'home', 'away', 'fielding', 'schedule', 'custom', 'pitch', 'park']) {
      files.push(join(ROOT, '.cache', 'mlb', String(season), `${name}.json`))
    }
  }
  assert(npbMeta.seasons.every(season => files.includes(join(ROOT, 'public', 'data', 's', `${season}.json`))))
  return [...new Set(files)].sort()
}

async function modelVersion(files, calibration) {
  const hash = createHash('sha256')
  hash.update(JSON.stringify(canonical({
    config: MODEL_CONFIG,
    calibration: {
      queryLeague: calibration.queryLeague,
      candidateLeague: calibration.candidateLeague,
      throughSeason: calibration.throughSeason,
    },
  })))
  for (const file of files) {
    hash.update(relative(ROOT, file).split(sep).join('/'))
    for await (const chunk of createReadStream(file)) hash.update(chunk)
  }
  return `overall-1-${hash.digest('hex').slice(0, 12)}`
}

function validateConfig(config) {
  assert.equal(config.blocks.length, 9)
  assert.equal(config.features.length, 44)
  assert.equal(new Set(config.features.map(feature => feature.key)).size, 44)
  for (const block of config.blocks) {
    const sum = config.features.filter(feature => feature.block === block.key).reduce((total, feature) => total + feature.weight, 0)
    assert(Math.abs(sum - 1) < 1e-12, `${block.key}: ${sum}`)
  }
  assert(Math.abs(config.blocks.reduce((total, block) => total + block.originalWeight, 0) - 0.93) < 1e-12)
  assert(Math.abs(config.blocks.reduce((total, block) => total + block.weight, 0) - 1) < 1e-12)
  assert(!config.features.some(feature => /xwoba|zoneMap|firstPitch/.test(feature.key)))
  assert.equal(config.variations, 200)
  for (const key of DISTRIBUTIONS) assert(Number.isFinite(config.distributionScales[key]) && config.distributionScales[key] > 0)
}

function validateProfiles(profiles) {
  const identities = new Set()
  for (const profile of profiles) {
    const identity = `${profile.league}:${profile.playerId}:${profile.season}`
    assert(!identities.has(identity), `Duplicate profile ${identity}.`)
    identities.add(identity)
    assert(profile.seasons.every(season => season <= profile.season), `Future trailing season in ${identity}.`)
    assert(!(profile.roles.length > 0 && profile.roles.every(role => role.position === 'P')), `P-only profile ${identity}.`)
    for (const value of Object.values(profile.values)) {
      assert(Number.isFinite(value.raw) && Number.isFinite(value.z) && Number.isFinite(value.se), `Non-finite scalar in ${identity}.`)
      assert(Number.isFinite(value.rel) && value.rel >= 0 && value.rel <= 1, `Invalid reliability in ${identity}.`)
    }
    for (const distribution of Object.values(profile.distributions)) {
      assert(Number.isFinite(distribution.rel) && distribution.rel >= 0 && distribution.rel <= 1, `Invalid distribution reliability in ${identity}.`)
      assert(distribution.rawShares.every(Number.isFinite) && distribution.shares.every(Number.isFinite), `Non-finite distribution in ${identity}.`)
    }
  }
}

function assertRealJoins(npbSeasons, mlbSeasons, npbProfiles, mlbProfiles) {
  const sato = npbSeasons.find(profile => profile.playerId === 2000051 && profile.season === 2026)
  assert.equal(sato.pa, 614)
  assert.equal(sato.bats, 'L')
  assert(sato.values.chase.n > 0)
  assert(sato.distributions.sprayDistribution.counts.reduce((a, b) => a + b, 0) > 0)
  const judge = mlbSeasons.find(profile => profile.playerId === 592450 && profile.season === 2025)
  assert.equal(judge.pa, 679)
  assert.equal(judge.bats, 'R')
  assert(judge.values.ev.value > 140 && judge.values.ev.value < 170)
  assert(judge.values.fbRv100)
  assert(judge.parkCoverage !== 'none')
  assert(npbProfiles.some(profile => profile.playerId === 2000051 && profile.season === 2026))
  assert(mlbProfiles.some(profile => profile.playerId === 592450 && profile.season === 2025 && profile.pa === 679))
}

console.time('NPB adapter')
const npbSeasons = await buildNpbSeasons(await buildNpbCompInputs())
console.timeEnd('NPB adapter')
console.time('MLB adapter')
const mlb = await buildMlbData()
console.timeEnd('MLB adapter')
console.time('Combined profiles')
const profiles = buildProfiles([...npbSeasons, ...mlb.seasons])
console.timeEnd('Combined profiles')
const npbProfiles = profiles.filter(profile => profile.league === 'NPB')
const mlbProfiles = profiles.filter(profile => profile.league === 'MLB')
assert.equal(npbProfiles.length + mlbProfiles.length, profiles.length)

MODEL_CONFIG.distributionScales = Object.fromEntries(DISTRIBUTIONS.map(key => [key, fitDistributionScale(mlbProfiles, key)]))
validateConfig(MODEL_CONFIG)
console.time('Historical NPB-to-MLB calibration')
const calibration = calibrateCrossLeague(npbProfiles, mlbProfiles, MODEL_CONFIG, { throughSeason: 2025 })
console.timeEnd('Historical NPB-to-MLB calibration')
assert(calibration.nearestDistances.length >= 30)
assert(calibration.strong < calibration.usable)
assert(calibration.usable < calibration.noComp)
assert(calibration.nearestDistances.every(Number.isFinite))

const npbMeta = JSON.parse(readFileSync(join(ROOT, 'public', 'data', 'meta.json'), 'utf8'))
const mlbSources = JSON.parse(readFileSync(join(ROOT, '.cache', 'mlb', 'sources.json'), 'utf8'))
console.time('Source hash')
const version = await modelVersion(rawInputFiles(npbMeta, mlbSources), calibration)
console.timeEnd('Source hash')
const model = {
  ...MODEL_CONFIG,
  version,
  generated: new Date().toISOString(),
  calibration,
  sources: { npb: npbMeta.generated, mlb: mlbSources.generated },
}
const npbDataset = { modelVersion: version, profiles: npbProfiles }
const mlbDataset = { modelVersion: version, profiles: mlbProfiles, players: mlb.players, teams: mlb.teams }
assertRealJoins(npbSeasons, mlb.seasons, npbProfiles, mlbProfiles)
validateProfiles(profiles)
assert.equal(npbDataset.modelVersion, model.version)
assert.equal(mlbDataset.modelVersion, model.version)

writeJson(join(OUTPUT, 'model.json'), model)
const npbFiles = writeDataset('npb', npbDataset)
const mlbFiles = writeDataset('mlb', mlbDataset)
const writtenModel = JSON.parse(readFileSync(join(OUTPUT, 'model.json'), 'utf8'))
const writtenNpb = readDataset('npb')
const writtenMlb = readDataset('mlb')
assert.equal(writtenNpb.modelVersion, writtenModel.version)
assert.equal(writtenMlb.modelVersion, writtenModel.version)
assert.deepEqual(writtenNpb, npbDataset)
assert.deepEqual(writtenMlb, mlbDataset)
validateConfig(writtenModel)
validateProfiles([...writtenNpb.profiles, ...writtenMlb.profiles])
console.log(JSON.stringify({
  version,
  seasons: { npb: npbSeasons.length, mlb: mlb.seasons.length },
  profiles: { npb: npbProfiles.length, mlb: mlbProfiles.length },
  players: mlb.players.length,
  calibration: {
    queries: calibration.nearestDistances.length,
    strong: calibration.strong,
    usable: calibration.usable,
    noComp: calibration.noComp,
  },
  distributionScales: MODEL_CONFIG.distributionScales,
  bytes: Object.fromEntries([...npbFiles, ...mlbFiles, 'model.json'].map(name => [name, statSync(join(OUTPUT, name)).size])),
}, null, 2))
