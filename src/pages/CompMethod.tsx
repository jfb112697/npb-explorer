import { Link } from 'react-router-dom'
import { Panel, Status } from '../components/ui'
import { MIN_FALLBACK_PA, MIN_REGULAR_PA } from '../lib/comps/config'
import { useCompModel } from '../lib/comps/data'

const distance = (value: number) => value.toFixed(3)
const percent = (value: number) => `${(value * 100).toFixed(2)}%`

export default function CompMethod() {
  const { data: model, loading, error } = useCompModel()

  return (
    <div className="page page-narrow">
      <header className="page-head">
        <h1>Profile similarity, not a projection</h1>
        <p className="lede">MLB comps describe resemblance between observed hitting profiles. They do not predict future performance, playing time, league translation, or success after a move between leagues.</p>
        <p className="comp-method-link"><Link to="/comps">Back to MLB comps</Link></p>
      </header>
      <Status loading={loading} error={error}>
        {model && (
          <>
            <Panel title="Data and candidate pool" note={`Model ${model.version} · Generated ${model.generated}`}>
              <p>NPB inputs come from the <a href="https://github.com/armstjc/Nippon-Baseball-Data-Repository" target="_blank" rel="noreferrer">Nippon Baseball Data Repository</a>, npb.jp, and NPB+ tracking. MLB inputs come from the <a href="https://statsapi.mlb.com/" target="_blank" rel="noreferrer">MLB Stats API</a> and three Baseball Savant leaderboards: <a href="https://baseballsavant.mlb.com/leaderboard/custom" target="_blank" rel="noreferrer">custom batting</a>, <a href="https://baseballsavant.mlb.com/leaderboard/pitch-arsenal-stats?type=batter" target="_blank" rel="noreferrer">pitch arsenal</a>, and <a href="https://baseballsavant.mlb.com/leaderboard/statcast-park-factors" target="_blank" rel="noreferrer">Statcast park factors</a>.</p>
              <p>Source timestamps: NPB <time dateTime={model.sources.npb}>{model.sources.npb}</time>; MLB <time dateTime={model.sources.mlb}>{model.sources.mlb}</time>. The browser reads versioned static JSON rather than calling these services live.</p>
              <p>Automatic recommendations rank non-pitcher MLB player-seasons with at least {MIN_REGULAR_PA} PA. Manual inspection also permits the {MIN_FALLBACK_PA}–{MIN_REGULAR_PA - 1} PA small-sample fallback. Batting side, defensive-role compatibility, at least 60% common feature coverage in each core block (production, discipline, and power), and at least 70% total common block coverage are eligibility gates. The visible automatic list keeps one season per MLB player.</p>
            </Panel>

            <Panel title="Park adjustment, shrinkage, and normalization">
              <p>Shared wOBA-style values use fixed linear weights in both leagues. NPB component park factors compare home and road rates over up to three trailing seasons; MLB uses Savant’s three-year rolling component indices. Log factors regress toward zero using between-park and sampling variances. Away events stay unchanged, home events are divided by the relevant component factor, and the splits are recombined. Tracking, pitch-location, defensive, and other fields without a common defensible adjustment are not park-adjusted.</p>
              <p>Rates use beta posteriors; continuous features use normal variance-components posteriors; spray and pitch-mix counts use Dirichlet smoothing. Reliability is estimated separately by league, with adjacent-season pairs for continuous features where enough pairs exist. Scalar posteriors become robust z-scores within league and season among non-pitcher hitters with at least 150 PA, using the median and a median-absolute-deviation scale. Defense is also normalized within primary position, and platoon gaps within batting side.</p>
              <p>Profiles pool the current and up to two preceding seasons with trailing weights <strong>0.60 / 0.27 / 0.13</strong>, renormalized across the seasons available. Age, height, and weight use the candidate season only; the other features use available trailing rows.</p>
            </Panel>

            <Panel title="Feature blocks and weights" note="Original block weights sum to 0.93. Effective weight is originalWeight/0.93, so the nine displayed blocks sum to one. Feature weights are relative within their block.">
              <div className="table-scroll">
                <table className="data">
                  <thead><tr><th>Block</th><th className="num">Original weight</th><th className="num">Effective weight</th></tr></thead>
                  <tbody>{model.blocks.map(block => (
                    <tr key={block.key}><td>{block.label}</td><td className="num">{percent(block.originalWeight)}</td><td className="num">{percent(block.originalWeight / 0.93)}</td></tr>
                  ))}</tbody>
                </table>
              </div>
              <div className="table-scroll">
                <table className="data">
                  <thead><tr><th>Block</th><th>Feature</th><th>Kind</th><th className="num">Within-block weight</th></tr></thead>
                  <tbody>{model.features.map(feature => (
                    <tr key={feature.key}><td>{model.blocks.find(block => block.key === feature.block)?.label ?? feature.block}</td><td>{feature.label}</td><td>{feature.kind}</td><td className="num">{percent(feature.weight)}</td></tr>
                  ))}</tbody>
                </table>
              </div>
            </Panel>

            <Panel title="Distance and missing data">
              <p>For a scalar feature <code>f</code>, the exact distance is:</p>
              <p><code>d_f = min(3, |z_target − z_candidate| / √(1 + se_target² + se_candidate²))</code></p>
              <p>Its pairwise reliability is <code>√(rel_target × rel_candidate)</code>. Feature distances combine with feature weight times pairwise reliability, then blocks combine with effective block weight times mean block reliability. Available block weights are normalized again for the final distance. Spray and pitch-mix distributions instead use scaled, capped symmetric Jensen–Shannon distance; compatible defensive positions use their declared position distance.</p>
              <p>Availability is pairwise: a feature enters only when both hitters have it. Missing values are never replaced with a league average or zero distance. Renormalization prevents missing fields from automatically helping or hurting a pair, while the separately reported coverage and eligibility gates prevent a very small common profile from looking conclusive. Lower distance means closer.</p>
            </Panel>

            <Panel title="Calibration and no-close-comp decisions">
              <p>Offline historical {model.calibration.queryLeague} hitter profiles with at least 250 PA through {model.calibration.throughSeason} are each compared with the regular {model.calibration.candidateLeague} candidate pool. The empirical reference is the set of nearest eligible distances from those actual cross-league queries. Thresholds are linearly interpolated quantiles: <strong>Strong</strong> at or below the 25th percentile ({distance(model.calibration.strong)}), <strong>Usable</strong> through the 60th ({distance(model.calibration.usable)}), and <strong>Weak</strong> through the 90th ({distance(model.calibration.noComp)}). Beyond the 90th-percentile cutoff, or below 70% coverage, the result is <strong>No close comp</strong>.</p>
              <p>These labels describe distance relative to this historical reference, not the probability that two players are alike or that either will perform well. A failed eligibility or coverage gate is a decision not to endorse a comp, even if an illustration can be calculated for manual inspection.</p>
            </Panel>

            <Panel title="Why the bars have signs">
              <p>For each available feature, the reference is the median distance for that feature across eligible candidates for the same target. A signed contribution is <code>final feature weight × (this pair’s distance − typical distance)</code>. A negative, left-side bar means <strong>Closer than typical</strong>; a positive, right-side bar means farther than typical.</p>
              <p>The chart reconciles exactly as <code>typicalDistance + contributions = finalDistance</code>. It explains how this pair differs from the target-specific typical eligible comparison; it is not a list of causes or a decomposition of player value.</p>
            </Panel>

            <Panel title="Stability and limitations">
              <p>The stability check uses 200 model-weight variations (the emitted configuration reports {model.variations}). Each independently multiplies every block’s weight by <code>exp(ε)</code>, where <code>ε ~ Normal(0,0.20²)</code>, and re-ranks the candidates. “Top five” frequency is sensitivity to those chosen weight perturbations, not sampling confidence or a probability of future success.</p>
              <ul>
                <li><strong>Fixed-zone differences:</strong> NPB and MLB zone aggregates do not share identical pitch-location definitions or measurement conditions.</li>
                <li><strong>Tracking definitions:</strong> provider definitions, coverage, and metric construction differ across leagues and eras; newer tracking fields may be absent historically.</li>
                <li><strong>PAA versus OAA:</strong> NPB PAA per zone chance and MLB OAA per defensive inning are different constructs. They are normalized within position and league season, never treated as the same published metric, and defensive coverage is incomplete.</li>
                <li><strong>MaxSprint and sustained speed:</strong> NPB MaxSprint and MLB sustained Sprint Speed are only within-league speed signals, with a 0.25 reliability ceiling—not raw-unit equivalents.</li>
                <li><strong>Coarse-family mapping:</strong> fastball, breaking, and off-speed groups hide pitch-type and pitch-shape differences.</li>
                <li><strong>Park approximation:</strong> component factors are regressed approximations, not complete environmental or player-specific adjustments.</li>
                <li><strong>Historical bio:</strong> current MLB height and weight measurements may be the only available values for some historical seasons, so those low-weight features can be anachronistic.</li>
                <li><strong>Zone maps:</strong> pitch-location maps are not included in the comp distance.</li>
                <li><strong>Game-block bootstrap:</strong> no game-block bootstrap is included, so the stability display does not quantify game-to-game sampling uncertainty.</li>
              </ul>
              <p>All outputs are descriptive profile similarity, not projections or forecasts. Small samples, source revisions, missing data, and cross-league measurement differences warrant caution even when a comp clears every gate.</p>
            </Panel>
          </>
        )}
      </Status>
    </div>
  )
}
