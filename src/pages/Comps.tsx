import { useMemo, useState, type ReactNode } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router-dom'
import { ContributionChart } from '../components/CompChart'
import { MlbPlayerSearch } from '../components/MlbPlayerSearch'
import { PlayerSearch } from '../components/PlayerSearch'
import { Panel, Select, Status } from '../components/ui'
import { usePlayers } from '../lib/data'
import { MIN_FALLBACK_PA, MIN_REGULAR_PA } from '../lib/comps/config'
import { useCompData, useCompModel } from '../lib/comps/data'
import { assessDistance, explainPair } from '../lib/comps/distance'
import type { CompModel, Comparison, HitterProfile, RankedCandidate } from '../lib/comps/types'
import { useRankings } from '../lib/comps/useRankings'

const distance = (value: number) => value.toFixed(3)
const percent = (value: number) => `${(value * 100).toFixed(1)}%`
const profileKey = (profile: HitterProfile) => `${profile.playerId}:${profile.season}`

function latestProfile(profiles: HitterProfile[], minimumPa = 0) {
  return profiles.filter(profile => profile.pa >= minimumPa)
    .reduce<HitterProfile | undefined>((latest, profile) => !latest || profile.season > latest.season ? profile : latest, undefined)
}

function referencePercentile(value: number, model: CompModel) {
  const distances = model.calibration.nearestDistances
  let low = 0
  let high = distances.length
  while (low < high) {
    const middle = Math.floor((low + high) / 2)
    if (distances[middle] <= value) low = middle + 1
    else high = middle
  }
  return distances.length ? low / distances.length * 100 : null
}

function formatPercentile(value: number | null) {
  if (value === null) return 'Unavailable'
  return `${value < 1 ? value.toFixed(1) : Math.round(value)}th percentile`
}

function primaryRole(profile: HitterProfile) {
  return [...profile.roles].sort((a, b) => b.innings - a.innings || b.games - a.games)[0]?.position ?? 'DH'
}

export default function Comps() {
  const { pathname } = useLocation()
  return pathname.endsWith('/methodology') ? <CompMethodology /> : <CompWorkflow />
}

function CompWorkflow() {
  const [params, setParams] = useSearchParams()
  const [selectionError, setSelectionError] = useState<string>()
  const comp = useCompData()
  const players = usePlayers()
  const model = comp.data?.model
  const npb = comp.data?.npb
  const mlb = comp.data?.mlb
  const data = useMemo(() => model && npb && mlb ? { model, npb, mlb } : undefined, [model, npb, mlb])
  const requestedNpb = Number(params.get('npb'))
  const requestedSeason = Number(params.get('season'))
  const requestedMlb = Number(params.get('mlb'))
  const requestedMlbSeason = Number(params.get('mlbSeason'))

  const targetProfiles = useMemo(() => data?.npb.profiles.filter(profile => profile.playerId === requestedNpb) ?? [], [data, requestedNpb])
  const target = useMemo(() => targetProfiles.find(profile => profile.season === requestedSeason) ?? latestProfile(targetProfiles), [targetProfiles, requestedSeason])
  const regularCandidates = useMemo(() => data?.mlb.profiles.filter(profile => profile.pa >= MIN_REGULAR_PA), [data])
  const rankings = useRankings(target, target ? regularCandidates : null, target ? data?.model : null)
  const top = useMemo(() => {
    const seen = new Set<number>()
    return (rankings.result?.top ?? []).filter(row => {
      if (seen.has(row.playerId)) return false
      seen.add(row.playerId)
      return true
    }).slice(0, 5)
  }, [rankings.result])
  const best = top[0]

  const explicitCandidate = useMemo(() => {
    if (!data || !requestedMlb) return undefined
    const profiles = data.mlb.profiles.filter(profile => profile.playerId === requestedMlb)
    return profiles.find(profile => profile.season === requestedMlbSeason)
      ?? latestProfile(profiles, MIN_FALLBACK_PA)
      ?? latestProfile(profiles)
  }, [data, requestedMlb, requestedMlbSeason])
  const manualCandidate = requestedMlb ? explicitCandidate : best?.profile
  const manualPool = useMemo(() => {
    const pool = data?.mlb.profiles.filter(profile => profile.pa >= MIN_FALLBACK_PA) ?? []
    if (manualCandidate && !pool.some(profile => profileKey(profile) === profileKey(manualCandidate))) {
      return [...pool, manualCandidate]
    }
    return pool
  }, [data, manualCandidate])
  const explanation = useMemo(() => target && manualCandidate && data
    ? explainPair(target, manualCandidate, manualPool, data.model)
    : undefined, [target, manualCandidate, manualPool, data])

  const npbNames = useMemo(() => new Map(players.data?.map(player => [player.id, player.n]) ?? []), [players.data])
  const mlbNames = useMemo(() => new Map(data?.mlb.players.map(player => [player.id, player.n]) ?? []), [data])
  const targetName = target ? npbNames.get(target.playerId) ?? `NPB player ${target.playerId}` : 'NPB hitter'
  const manualName = manualCandidate ? mlbNames.get(manualCandidate.playerId) ?? `MLB player ${manualCandidate.playerId}` : 'MLB hitter'
  const manualSeasons = useMemo(() => {
    if (!data || !manualCandidate) return []
    const seasons = data.mlb.profiles.filter(profile => profile.playerId === manualCandidate.playerId && profile.pa >= MIN_FALLBACK_PA)
    if (!seasons.some(profile => profileKey(profile) === profileKey(manualCandidate))) seasons.push(manualCandidate)
    return seasons.sort((a, b) => b.season - a.season)
  }, [data, manualCandidate])
  const assessment = best && data ? assessDistance(best.distance, best.comparison.coverage, data.model) : null
  const noClose = assessment === 'No close comp'

  const set = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params)
    for (const [key, value] of Object.entries(changes)) {
      if (value === null) next.delete(key)
      else next.set(key, value)
    }
    setParams(next)
  }
  const chooseCandidate = (candidate: HitterProfile) => {
    setSelectionError(undefined)
    set({ mlb: String(candidate.playerId), mlbSeason: String(candidate.season) })
  }
  const loading = comp.loading || players.loading
  const error = [comp.error, players.error].filter(Boolean).join('; ') || undefined

  return (
    <div className="page comps-page">
      <header className="page-head">
        <h1>MLB comps</h1>
        <p className="lede">Compare an NPB hitting profile with MLB player-seasons. Similarity is descriptive, not a projection.</p>
        <p className="comp-method-link"><Link to="/comps/methodology">How MLB comps work</Link>{data && <span> · Model {data.model.version}</span>}</p>
      </header>
      <Status loading={loading} error={error}>
        {data && players.data && (
          <>
            <Panel title="Choose an NPB hitter" note="Only non-pitcher hitting profiles can be compared. The latest available season is selected by default.">
              <div className="comp-selector-row">
                <PlayerSearch placeholder="Search NPB hitters" onPick={player => {
                  const profiles = data.npb.profiles.filter(profile => profile.playerId === player.id)
                  const latest = latestProfile(profiles)
                  if (!latest) {
                    setSelectionError(`${player.n} has no non-pitcher hitting profile in the comp data.`)
                    return
                  }
                  setSelectionError(undefined)
                  set({ npb: String(player.id), season: String(latest.season), mlb: null, mlbSeason: null })
                }} />
                {target && (
                  <Select label="NPB season" value={target.season} onChange={season => set({ season, mlb: null, mlbSeason: null })}
                    options={targetProfiles.map(profile => profile.season).sort((a, b) => b - a).map(season => ({ value: season, label: String(season) }))} />
                )}
              </div>
              {selectionError && <p className="notice comp-notice" role="alert">{selectionError}</p>}
              {target && (
                <div className="comp-target-summary">
                  <strong>{targetName}</strong><span>{target.season} · {primaryRole(target)} · {target.pa} PA</span>
                  <span>Profile seasons used: {target.seasons.join(', ')}</span>
                </div>
              )}
            </Panel>

            {!target ? (
              <Panel title={requestedNpb ? 'NPB hitting profile not found' : 'Start with an NPB hitter'}>
                <p className="empty">{requestedNpb
                  ? 'No non-pitcher hitting profile matches this NPB ID. Search for another hitter.'
                  : 'Search for an NPB hitter to calculate automatic comps. No player is selected by default.'}</p>
              </Panel>
            ) : (
              <>
                {target.pa < MIN_REGULAR_PA && (
                  <p className="notice comp-notice"><strong>Small NPB sample:</strong> {targetName} has {target.pa} PA in {target.season}. Treat the profile and its comparisons cautiously.</p>
                )}
                <section aria-labelledby="automatic-comps">
                  <div className="section-head"><h2 id="automatic-comps">Automatic recommendations</h2><span className="muted">MLB player-seasons with at least {MIN_REGULAR_PA} PA</span></div>
                  <Status loading={rankings.loading} error={rankings.error}>
                    {rankings.result && !best && (
                      <p className="notice comp-notice"><strong>No close comp</strong><br />No MLB player-season passed the eligibility and coverage gates for this target.</p>
                    )}
                    {best && data && (
                      <>
                        {noClose && (
                          <p className="notice comp-notice"><strong>No close comp</strong><br />The nearest eligible profiles exceed the empirical distance cutoff or have inadequate coverage. They are illustrations, not endorsed matches.</p>
                        )}
                        <div className="comp-results" data-testid="comp-results">
                          <CompCard row={best} title="Best MLB comp" name={mlbNames.get(best.playerId) ?? `MLB player ${best.playerId}`}
                            team={data.mlb.teams[String(best.profile.teamId)]?.abbr} model={data.model} testId="comp-best"
                            selected={manualCandidate?.playerId === best.playerId && manualCandidate.season === best.season} noClose={noClose} />
                          <div className="comp-alternates" aria-label="Alternate MLB comps">
                            {top.slice(1).map((row, index) => (
                              <CompCard key={profileKey(row.profile)} row={row} title={`Alternate ${index + 1}`}
                                name={mlbNames.get(row.playerId) ?? `MLB player ${row.playerId}`} team={data.mlb.teams[String(row.profile.teamId)]?.abbr}
                                model={data.model} testId={`comp-alternate-${index}`} noClose={noClose}
                                selected={manualCandidate?.playerId === row.playerId && manualCandidate.season === row.season}
                                onSelect={() => chooseCandidate(row.profile)} />
                            ))}
                          </div>
                        </div>
                      </>
                    )}
                  </Status>
                </section>

                <Panel title="Check a specific MLB hitter" note={`Manual rank uses the unperturbed ${MIN_FALLBACK_PA}+ PA eligible player-season pool, not the ${MIN_REGULAR_PA}+ PA recommended ranking.`}>
                  <div className="comp-selector-row comp-manual-controls">
                    <MlbPlayerSearch players={data.mlb.players as import('../lib/comps/mlb-adapter').MlbPlayerInfo[]} teams={data.mlb.teams} onPick={player => {
                      const profiles = data.mlb.profiles.filter(profile => profile.playerId === player.id)
                      const selected = latestProfile(profiles, MIN_FALLBACK_PA) ?? latestProfile(profiles)
                      if (!selected) {
                        setSelectionError(`${player.n} has no MLB hitting profile in the comp data.`)
                        return
                      }
                      chooseCandidate(selected)
                    }} />
                    {manualCandidate && (
                      <Select label="MLB season" value={manualCandidate.season} onChange={season => set({ mlb: String(manualCandidate.playerId), mlbSeason: season })}
                        options={manualSeasons.map(profile => ({ value: profile.season, label: `${profile.season} (${profile.pa} PA)` }))} />
                    )}
                    <button className="btn" type="button" onClick={() => set({ mlb: null, mlbSeason: null })}>Reset to best comp</button>
                  </div>
                  {selectionError && <p className="notice comp-notice" role="alert">{selectionError}</p>}
                  {requestedMlb > 0 && !manualCandidate && (
                    <p className="notice comp-notice">That MLB player is not in the comp data. Search for another hitter or reset to the best comp.</p>
                  )}
                  {manualCandidate && explanation && (
                    <div className="comp-manual-result">
                      <div className="comp-pair-head">
                        <div><h3>{manualName}</h3><p>{manualCandidate.season} · {data.mlb.teams[String(manualCandidate.teamId)]?.abbr ?? 'MLB'} · {primaryRole(manualCandidate)} · {manualCandidate.pa} PA</p></div>
                        <span>Profile seasons used: {manualCandidate.seasons.join(', ')}</span>
                      </div>
                      {!explanation.comparison.eligible ? (
                        <div className="notice comp-notice">
                          <strong>No comp score for this pair.</strong>
                          <ul className="comp-reasons">{explanation.comparison.reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>
                        </div>
                      ) : (
                        <>
                          {explanation.comparison.fallback && (
                            <p className="notice comp-notice"><strong>Small-sample fallback:</strong> This MLB season has {manualCandidate.pa} PA. It is available for manual inspection but excluded from the {MIN_REGULAR_PA}+ PA automatic ranking.</p>
                          )}
                          <div className="comp-manual-metrics">
                            <span>Distance <strong>{distance(explanation.comparison.distance!)}</strong> <small>lower is closer</small></span>
                            <span>Coverage <strong>{percent(explanation.comparison.coverage)}</strong></span>
                            <span>Unperturbed rank <strong>#{explanation.rank ?? '—'} of {explanation.eligibleCandidates}</strong><small>eligible {MIN_FALLBACK_PA}+ PA player-seasons</small></span>
                          </div>
                          <BlockSummary comparison={explanation.comparison} />
                          <ContributionChart explanation={explanation} targetName={targetName} candidateName={manualName} />
                        </>
                      )}
                    </div>
                  )}
                </Panel>
              </>
            )}
          </>
        )}
      </Status>
    </div>
  )
}

function CompCard({ row, title, name, team, model, testId, selected, noClose, onSelect }: {
  row: RankedCandidate
  title: string
  name: string
  team?: string
  model: CompModel
  testId: string
  selected: boolean
  noClose: boolean
  onSelect?: () => void
}) {
  const assessment = assessDistance(row.distance, row.comparison.coverage, model)
  const stability = Math.round(row.top5Stability * model.variations)
  const content: ReactNode = (
    <>
      <span className="comp-card-kicker">{title}</span>
      <strong className="comp-card-name">{name}</strong>
      <span className="comp-card-meta">{row.season} · {team ?? 'MLB'} · {primaryRole(row.profile)} · {row.profile.pa} PA</span>
      {noClose && <span className="comp-partial">Partial-profile illustration</span>}
      <span className="comp-distance">{distance(row.distance)}</span>
      <span className="comp-assessment" data-assessment={assessment}>{assessment}</span>
      <span className="comp-card-detail">Empirical reference: {formatPercentile(referencePercentile(row.distance, model))} · lower is closer</span>
      <span className="comp-card-detail">Weighted coverage: {percent(row.comparison.coverage)}</span>
      <span className="comp-card-detail">Profile seasons used: {row.profile.seasons.join(', ')}</span>
      {testId === 'comp-best' ? (
        <span className="comp-stability" data-testid="comp-stability">top five in {stability} of {model.variations} model-weight variations</span>
      ) : (
        <span className="comp-stability">top five in {stability} of {model.variations} model-weight variations</span>
      )}
    </>
  )
  const className = `comp-card${selected ? ' selected' : ''}${onSelect ? ' comp-alternate' : ''}`
  return onSelect
    ? <button type="button" className={className} data-testid={testId} aria-pressed={selected} onClick={onSelect}>{content}</button>
    : <article className={className} data-testid={testId}>{content}</article>
}

function BlockSummary({ comparison }: { comparison: Comparison }) {
  const labels = new Map(comparison.blocks.map(block => [block.key, block.key]))
  const available = comparison.blocks.filter(block => block.distance !== null)
  const strongest = [...available].sort((a, b) => a.distance! - b.distance!).slice(0, 3)
  const disagreements = [...available].sort((a, b) => b.distance! - a.distance!).slice(0, 2)
  const names: Record<string, string> = {
    production: 'Production', discipline: 'Swing decisions and contact', power: 'Power and contact quality',
    spray: 'Spray and batted-ball shape', pitchFamily: 'Pitch-family profile', platoon: 'Platoon shape',
    defense: 'Position and defense', running: 'Baserunning and speed', ageRole: 'Age, body, and playing-time role',
  }
  const renderBlocks = (blocks: typeof available) => blocks.map(block => (
    <li key={block.key}><span>{names[labels.get(block.key) ?? block.key] ?? block.key}</span><strong>{distance(block.distance!)}</strong><small>{percent(block.coverage)} feature coverage</small></li>
  ))
  return (
    <div className="comp-block-grid">
      <section><h3>Strongest matching blocks</h3><ul className="comp-block-list">{renderBlocks(strongest)}</ul></section>
      <section><h3>Largest disagreements</h3><ul className="comp-block-list">{renderBlocks(disagreements)}</ul></section>
    </div>
  )
}

function CompMethodology() {
  const { data: model, loading, error } = useCompModel()
  return (
    <div className="page page-narrow">
      <header className="page-head">
        <h1>Profile similarity, not a projection</h1>
        <p className="lede">MLB comps compare hitting profiles. They do not predict future performance, playing time, or success after a move between leagues.</p>
      </header>
      <Status loading={loading} error={error}>
        {model && (
          <>
            <p className="muted">Model version {model.version} · Generated {model.generated}</p>
            <Panel title="Data and candidate pool">
              <p>Automatic recommendations rank eligible MLB hitter seasons with at least {MIN_REGULAR_PA} PA. Manual inspection also permits the {MIN_FALLBACK_PA}–{MIN_REGULAR_PA - 1} PA small-sample fallback. Batting side, defensive-role compatibility, and common-feature coverage are eligibility gates.</p>
            </Panel>
            <Panel title="Distance and missing data">
              <p>Distances compare normalized, reliability-adjusted features within nine blocks. Only features available for both hitters are compared; missing values are never replaced with league average. Coverage is reported separately, and lower distance means closer.</p>
            </Panel>
            <Panel title="Calibration and stability">
              <p>Strong, Usable, Weak, and No close comp thresholds come from historical nearest-neighbor distances: {distance(model.calibration.strong)}, {distance(model.calibration.usable)}, and {distance(model.calibration.noComp)}. Recommendations are re-ranked across {model.variations} model-weight variations; stability is sensitivity to those weights, not sampling confidence.</p>
            </Panel>
            <Panel title="Why the bars have signs">
              <p>Signed feature bars compare this pair with the target-specific typical eligible comparison. Left bars are closer than typical and right bars are farther than typical. The typical distance plus all signed contributions equals the final distance.</p>
            </Panel>
            <p><Link className="btn" to="/comps">Find MLB comps</Link></p>
          </>
        )}
      </Status>
    </div>
  )
}
