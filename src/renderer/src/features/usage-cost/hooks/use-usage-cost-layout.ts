import type {
  UsageCostLayout,
  UsageCostLayoutQuery,
  UsageCostLayoutResult,
} from '@shared/types/usage-cost'
import { useIsFetching, useQuery, useQueryClient } from '@tanstack/react-query'
import { usageCostLayoutQueryOptions, usageCostQueryKeys } from '@/queries/usage-cost'
import { ipcErrorMessage } from '@/shared/lib/ipc-error-message'
import { createRendererLogger } from '@/shared/lib/logger'
import { useUsageCostPageStore } from '../state/usage-cost-page-store'
import { useUsageCostPreferencesStore } from '../state/usage-cost-preferences-store'

const logger = createRendererLogger('usage-cost')

type LayoutResult<Layout extends UsageCostLayout> = Extract<
  UsageCostLayoutResult,
  { layout: Layout }
>

function isLayout<Layout extends UsageCostLayout>(
  result: UsageCostLayoutResult,
  layout: Layout,
): result is LayoutResult<Layout> {
  return result.layout === layout
}

/** The answer one Usage layout shows, with what the page needs to say about it. */
export interface UsageCostLayoutState<Layout extends UsageCostLayout> {
  /** The latest answer, or the previous range's while the new one loads; null before the first. */
  readonly data: LayoutResult<Layout> | null
  /** The shown numbers belong to the previous range or origin. */
  readonly isUpdating: boolean
  readonly errorMessage: string | null
  readonly retry: () => void
}

function useUsageCostLayout<Layout extends UsageCostLayout>(layout: Layout) {
  const preset = useUsageCostPreferencesStore((state) => state.preset)
  const origin = useUsageCostPageStore((state) => state.origin)
  const query = useQuery({
    ...usageCostLayoutQueryOptions({ preset, origin, layout }),
    select: (result) => (isLayout(result, layout) ? result : null),
  })
  const state: UsageCostLayoutState<Layout> = {
    data: query.data ?? null,
    isUpdating: query.isPlaceholderData,
    errorMessage: query.isError ? ipcErrorMessage(query.error) : null,
    retry: () => {
      void query.refetch()
    },
  }
  return state
}

/** The Projects layout: the totals strip, the chart and the project list read it. */
export function useProjectsLayout() {
  return useUsageCostLayout('projects')
}

/** The Models layout, read the first time its tab opens. */
export function useModelsLayout() {
  return useUsageCostLayout('models')
}

/** The Hives & sessions layout, read the first time its tab opens. */
export function useHivesLayout() {
  return useUsageCostLayout('hives')
}

/** True while any Usage layout the page shows is reading. */
export function useUsageCostIsFetching() {
  return useIsFetching({ queryKey: usageCostQueryKeys.layouts }) > 0
}

/** Re-reads every Usage layout the page shows. */
export function useRefreshUsageCost() {
  const queryClient = useQueryClient()
  return () => {
    void queryClient.invalidateQueries({ queryKey: usageCostQueryKeys.layouts })
  }
}

/**
 * Starts reading what the page opens on, for the sidebar's Usage & Cost row: the remembered layout
 * and the Projects layout the totals strip reads, over the remembered range and every origin (the
 * origin filter resets each visit).
 */
export function usePrefetchUsageCostPage() {
  const queryClient = useQueryClient()
  return () => {
    const { layout, preset } = useUsageCostPreferencesStore.getState()
    const layouts: readonly UsageCostLayout[] =
      layout === 'projects' ? [layout] : ['projects', layout]
    for (const shown of layouts) {
      const query: UsageCostLayoutQuery = { preset, origin: 'all', layout: shown }
      // A failed read ahead is only logged: the page reads it again and shows its own failure.
      void queryClient.query(usageCostLayoutQueryOptions(query)).catch((error: unknown) => {
        logger.warn('Failed to prefetch Usage & Cost', {
          layout: shown,
          message: ipcErrorMessage(error),
        })
      })
    }
  }
}
