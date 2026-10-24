import { useEffect, useState } from 'react'
import type { rankProfiles } from './rank.ts'
import type { CompModel, HitterProfile } from './types.ts'

type RankResult = ReturnType<typeof rankProfiles>
type WorkerResponse = { ok: true; result: RankResult } | { ok: false; error: string }
interface RankingState {
  target: HitterProfile
  candidates: HitterProfile[]
  model: CompModel
  result?: RankResult
  error?: string
}

export function useRankings(
  target: HitterProfile | null | undefined,
  candidates: HitterProfile[] | null | undefined,
  model: CompModel | null | undefined,
): { loading: boolean; error?: string; result?: RankResult } {
  const [state, setState] = useState<RankingState>()

  useEffect(() => {
    if (!target || !candidates || !model) return
    let live = true
    const worker = new Worker(new URL('./rank.worker.ts', import.meta.url), { type: 'module' })
    const finish = (response: WorkerResponse) => {
      if (!live) return
      setState(response.ok
        ? { target, candidates, model, result: response.result }
        : { target, candidates, model, error: response.error })
      worker.terminate()
    }
    worker.onmessage = (event: MessageEvent<WorkerResponse>) => finish(event.data)
    worker.onerror = event => {
      if (!live) return
      setState({ target, candidates, model, error: event.message })
      worker.terminate()
    }
    worker.postMessage({ target, candidates, model })
    return () => {
      live = false
      worker.terminate()
    }
  }, [target, candidates, model])

  if (!target || !candidates || !model) return { loading: false }
  if (state?.target !== target || state.candidates !== candidates || state.model !== model) {
    return { loading: true }
  }
  return { result: state.result, error: state.error, loading: false }
}
