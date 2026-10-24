import { useMemo, useState } from 'react'
import { BLOCKS, FEATURES } from '../lib/comps/config'
import type { Explanation, FeatureDistance } from '../lib/comps/types'

const definitions = new Map(FEATURES.map(feature => [feature.key, feature]))
const blockLabels = new Map(BLOCKS.map(block => [block.key, block.label]))
const distance = (value: number) => value.toFixed(3)
const signedDistance = (value: number) => `${value > 0 ? '+' : ''}${distance(value)}`
const percentile = (value: number | null | undefined) => value == null ? '—' : `${Math.round(value)}th`

export function ContributionChart({ explanation, targetName, candidateName }: {
  explanation: Explanation
  targetName: string
  candidateName: string
}) {
  const [showAll, setShowAll] = useState(false)
  const finalDistance = explanation.typicalDistance + explanation.contributionSum
  const rows = explanation.comparison.features.filter(row => row.available && row.contribution !== null)
  const sortedRows = useMemo(() => [...rows].sort((a, b) =>
    Math.abs(Number(b.contribution)) - Math.abs(Number(a.contribution))), [rows])
  const max = Math.max(0.0001, ...rows.map(row => Math.abs(Number(row.contribution))))
  const visibleRows = showAll ? sortedRows : sortedRows.slice(0, 12)
  const groupedRows = useMemo(() => {
    const groups = new Map<string, FeatureDistance[]>()
    for (const row of visibleRows) groups.set(row.block, [...(groups.get(row.block) ?? []), row])
    return [...groups]
  }, [visibleRows])

  return (
    <section
      className="comp-contributions"
      data-testid="contribution-chart"
      data-equation="typicalDistance + contributionSum = finalDistance"
      data-baseline={explanation.typicalDistance}
      data-final={finalDistance}
      data-contribution-sum={explanation.contributionSum}
      aria-label={`Feature contributions: ${targetName} and ${candidateName}`}
    >
      <div className="comp-equation" aria-label={`Typical distance ${distance(explanation.typicalDistance)} plus contributions ${signedDistance(explanation.contributionSum)} equals final distance ${distance(finalDistance)}`}>
        <span>Typical distance <strong>{distance(explanation.typicalDistance)}</strong></span>
        <span aria-hidden="true">+</span>
        <span>Contributions <strong>{signedDistance(explanation.contributionSum)}</strong></span>
        <span aria-hidden="true">=</span>
        <span>Final distance <strong>{distance(finalDistance)}</strong></span>
      </div>
      <div className="comp-contribution-legend" aria-hidden="true">
        <span>← Closer than typical</span><span>Farther than typical →</span>
      </div>
      {groupedRows.map(([block, blockRows]) => (
        <section className="comp-contribution-block" key={block} aria-label={blockLabels.get(block as FeatureDistance['block'])}>
          <h3>{blockLabels.get(block as FeatureDistance['block']) ?? block}</h3>
          {blockRows.map(row => {
            const contribution = Number(row.contribution)
            const width = Math.abs(contribution) / max * 50
            const style = contribution < 0
              ? { left: `${50 - width}%`, width: `${width}%` }
              : { left: '50%', width: `${width}%` }
            const definition = definitions.get(row.key)
            return (
              <div className="comp-contribution-row" key={row.key} data-feature={row.key} data-contribution={contribution}>
                <div className="comp-contribution-label">{definition?.label ?? row.key}</div>
                <div className="comp-contribution-values">
                  <span><abbr title={targetName}>NPB</abbr> {row.targetText} ({percentile(row.target?.pct)})</span>
                  <span><abbr title={candidateName}>MLB</abbr> {row.candidateText} ({percentile(row.candidate?.pct)})</span>
                </div>
                <div className="comp-contribution-track" aria-hidden="true">
                  <span className="comp-contribution-zero" />
                  <span className={contribution < 0 ? 'comp-contribution-closer' : 'comp-contribution-farther'} style={style} />
                </div>
                <span className={contribution < 0 ? 'comp-contribution-value comp-contribution-closer' : 'comp-contribution-value comp-contribution-farther'}>
                  {signedDistance(contribution)} {contribution < 0 ? 'closer' : 'farther'}
                </span>
              </div>
            )
          })}
        </section>
      ))}
      {sortedRows.length > 12 && (
        <button className="btn" type="button" aria-expanded={showAll} onClick={() => setShowAll(value => !value)}>
          {showAll ? 'Top 12 features' : `All features (${sortedRows.length})`}
        </button>
      )}
      <div className="table-scroll">
        <table className="data comp-contribution-table">
          <caption>All compared and unavailable features for {targetName} and {candidateName}</caption>
          <thead><tr>
            <th scope="col">Block</th><th scope="col">Feature</th><th scope="col">NPB</th><th scope="col">MLB</th>
            <th scope="col">Weight</th><th scope="col">Typical distance</th><th scope="col">Distance</th><th scope="col">Contribution</th>
          </tr></thead>
          <tbody>
            {explanation.comparison.features.map(row => (
              <tr key={row.key} data-feature={row.key} data-available={row.available}>
                <td>{blockLabels.get(row.block) ?? row.block}</td>
                <td>{definitions.get(row.key)?.label ?? row.key}</td>
                <td>{row.targetText}</td>
                <td>{row.candidateText}</td>
                <td className="num">{row.available ? `${(row.weight * 100).toFixed(1)}%` : 'Not compared'}</td>
                <td className="num">{row.typical == null ? 'Not compared' : distance(row.typical)}</td>
                <td className="num">{row.distance == null ? 'Not compared' : distance(row.distance)}</td>
                <td className="num">{row.contribution == null ? 'Not compared' : signedDistance(row.contribution)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}
