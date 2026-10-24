/// <reference lib="webworker" />
import { rankProfiles } from './rank.ts'
const scope = self as unknown as DedicatedWorkerGlobalScope
scope.onmessage = event => {
  try {
    const { target, candidates, model } = event.data
    scope.postMessage({ ok: true, result: rankProfiles(target, candidates, model, 200) })
  } catch (error) {
    scope.postMessage({ ok: false, error: error instanceof Error ? error.message : String(error) })
  }
}
