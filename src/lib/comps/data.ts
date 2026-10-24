import { useEffect, useState } from 'react'
import { load, useLoad, type Loaded } from '../data.ts'
import type { CompModel, MlbDataset, ProfileDataset } from './types.ts'

export interface CompData {
  model: CompModel
  npb: ProfileDataset
  mlb: MlbDataset
}

type DatasetIndex<T> = Omit<T, 'profiles'> & { shards: string[] }

function useCompDataset<T extends ProfileDataset>(path: string): Loaded<T> {
  const index = useLoad<DatasetIndex<T>>(path)
  const key = index.data?.shards.join('|') ?? ''
  const [state, setState] = useState<{ key: string; data?: T; error?: string }>({ key: '' })
  useEffect(() => {
    const dataset = index.data
    if (!dataset) return
    let live = true
    const { shards, ...metadata } = dataset
    Promise.all(shards.map(shard => load<ProfileDataset>(`comps/${shard}`))).then(parts => {
      for (const part of parts) {
        if (part.modelVersion !== dataset.modelVersion) throw new Error('Comp shard version does not match its index.')
      }
      if (live) setState({ key, data: { ...metadata, profiles: parts.flatMap(part => part.profiles) } as unknown as T })
    }, (error: Error) => live && setState({ key, error: error.message }))
    return () => { live = false }
  }, [index.data, key])
  if (!index.data) return { error: index.error, loading: index.loading }
  if (state.key !== key) return { loading: true }
  return { data: state.data, error: state.error, loading: false }
}

export const useCompModel = () => useLoad<CompModel>('comps/model.json')

export function useCompData(): Loaded<CompData> {
  const model = useCompModel()
  const npb = useCompDataset<ProfileDataset>('comps/npb.json')
  const mlb = useCompDataset<MlbDataset>('comps/mlb.json')
  const error = [model.error, npb.error, mlb.error].filter(Boolean).join('; ') || undefined
  const loading = model.loading || npb.loading || mlb.loading
  if (!model.data || !npb.data || !mlb.data) return { error, loading }
  if (npb.data.modelVersion !== model.data.version || mlb.data.modelVersion !== model.data.version) {
    return { error: 'Comp data version does not match the model version.', loading: false }
  }
  return { data: { model: model.data, npb: npb.data, mlb: mlb.data }, error, loading: false }
}
