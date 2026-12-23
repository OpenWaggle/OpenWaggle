import { useQuery } from '@tanstack/react-query'
import { parallelWaggleDefaultsQueryOptions } from '@/queries/parallel-waggle'
import { effectiveSettings, type ParallelWaggleDraft } from '../lib/parallel-waggle-draft'

/** The Waggle Mode page's defaults with this message's overrides on top. */
export function useParallelWaggleSettings(draft: ParallelWaggleDraft) {
  const defaults = useQuery(parallelWaggleDefaultsQueryOptions).data
  return { defaults, settings: effectiveSettings(defaults, draft.overrides) }
}
