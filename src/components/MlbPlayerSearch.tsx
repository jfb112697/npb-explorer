import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { MlbPlayerInfo } from '../lib/comps/mlb-adapter'
import { searchPlayers } from './PlayerSearch'
import { Avatar } from './ui'

export function MlbPlayerSearch({ players, teams, onPick, placeholder = 'Search MLB players' }: {
  players: MlbPlayerInfo[]
  teams: Record<string, { abbr: string; name: string }>
  onPick: (player: MlbPlayerInfo) => void
  placeholder?: string
}) {
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const listId = useId()
  const root = useRef<HTMLDivElement>(null)
  const results = useMemo(() => searchPlayers(players, q) as MlbPlayerInfo[], [players, q])

  useEffect(() => {
    const close = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [])

  const pick = (player: MlbPlayerInfo) => {
    onPick(player)
    setQ('')
    setOpen(false)
  }

  return (
    <div className="search" ref={root}>
      <input
        data-testid="mlb-search-input"
        type="search"
        value={q}
        placeholder={placeholder}
        role="combobox"
        aria-expanded={open && results.length > 0}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && results[active] ? `${listId}-${active}` : undefined}
        aria-label={placeholder}
        onChange={event => { setQ(event.target.value); setOpen(true); setActive(0) }}
        onFocus={() => setOpen(true)}
        onKeyDown={event => {
          if (event.key === 'ArrowDown') { event.preventDefault(); setActive(value => Math.min(results.length - 1, value + 1)) }
          else if (event.key === 'ArrowUp') { event.preventDefault(); setActive(value => Math.max(0, value - 1)) }
          else if (event.key === 'Enter' && results[active]) { event.preventDefault(); pick(results[active]) }
          else if (event.key === 'Escape') setOpen(false)
        }}
      />
      {open && q.trim() && (
        <ul className="search-results" id={listId} role="listbox">
          {results.length === 0 && <li className="search-empty" role="status">No MLB player matches “{q.trim()}”. Try a surname.</li>}
          {results.map((player, index) => {
            const last = player.s[player.s.length - 1]
            const first = player.s[0]
            return (
              <li
                key={player.id}
                id={`${listId}-${index}`}
                role="option"
                aria-selected={index === active}
                onMouseEnter={() => setActive(index)}
                onMouseDown={event => { event.preventDefault(); pick(player) }}
              >
                <Avatar player={player} team={last[1]} size={32} />
                <span className="search-name">{player.n}</span>
                <span className="search-meta">
                  <span>{teams[String(last[1])]?.abbr ?? '—'}</span>
                  <span>{last[2]}</span>
                  <span>{first[0] === last[0] ? last[0] : `${first[0]}–${String(last[0]).slice(2)}`}</span>
                </span>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
