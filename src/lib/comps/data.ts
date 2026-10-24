import { useLoad, type Loaded } from '../data.ts'
import type { CompModel, MlbDataset, ProfileDataset } from './types.ts'

export interface CompData {
  model: CompModel
  npb: ProfileDataset
  mlb: MlbDataset
}

export const useCompModel = () => useLoad<CompModel>('comps/model.json')

export function useCompData(): Loaded<CompData> {
  const model = useCompModel()
  const npb = useLoad<ProfileDataset>('comps/npb.json')
  const mlb = useLoad<MlbDataset>('comps/mlb.json')
  const error = [model.error, npb.error, mlb.error].filter(Boolean).join('; ') || undefined
  const loading = model.loading || npb.loading || mlb.loading
  if (!model.data || !npb.data || !mlb.data) return { error, loading }
  if (npb.data.modelVersion !== model.data.version || mlb.data.modelVersion !== model.data.version) {
    return { error: 'Comp data version does not match the model version.', loading: false }
  }
  return { data: { model: model.data, npb: npb.data, mlb: mlb.data }, error, loading: false }
}
