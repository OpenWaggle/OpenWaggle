import type {
  UsageCostModelRow,
  UsageCostProjectRow,
  UsageCostQuery,
  UsageCostSessionQuery,
} from '@shared/types/usage-cost'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useMemo, useState } from 'react'
import {
  usageCostQueryKeys,
  usageCostSessionsQueryOptions,
  usageCostViewQueryOptions,
} from '@/queries/usage-cost'
import { ipcErrorMessage } from '@/shared/lib/ipc-error-message'

/** The drill-down selections derived from clicking a chart bar or a breakdown row. */
export interface UsageCostDrillDown {
  readonly day?: string
  readonly provider?: string
  readonly modelId?: string
  /** Resolved project path group key, sent to the session query. */
  readonly projectPath?: string | null
  /** UI-only display label for the selection summary; never sent to the query. */
  readonly projectLabel?: string
}

const DEFAULT_QUERY: UsageCostQuery = { preset: '30d', origin: 'all' }

export function useUsageCostView() {
  const [query, setQuery] = useState(DEFAULT_QUERY)
  const [drillDown, setDrillDown] = useState<UsageCostDrillDown>({})
  const queryClient = useQueryClient()

  const viewQuery = useQuery(usageCostViewQueryOptions(query))
  const sessionQuery: UsageCostSessionQuery = useMemo(
    () => ({
      preset: query.preset,
      origin: query.origin,
      ...(drillDown.day === undefined ? {} : { day: drillDown.day }),
      ...(drillDown.provider === undefined ? {} : { provider: drillDown.provider }),
      ...(drillDown.modelId === undefined ? {} : { modelId: drillDown.modelId }),
      ...(drillDown.projectPath === undefined ? {} : { projectPath: drillDown.projectPath }),
    }),
    [query, drillDown],
  )
  const sessionsQuery = useQuery(usageCostSessionsQueryOptions(sessionQuery))

  const refresh = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: usageCostQueryKeys.view(query) })
    void queryClient.invalidateQueries({ queryKey: usageCostQueryKeys.sessions(sessionQuery) })
  }, [queryClient, query, sessionQuery])

  const setRange = useCallback((preset: UsageCostQuery['preset']) => {
    setQuery((current) => ({ ...current, preset }))
  }, [])

  const setOrigin = useCallback((origin: UsageCostQuery['origin']) => {
    setQuery((current) => ({ ...current, origin }))
  }, [])

  const toggleDay = useCallback((day: string) => {
    setDrillDown(({ day: shownDay, ...rest }) => (shownDay === day ? rest : { ...rest, day }))
  }, [])

  const toggleModel = useCallback((model: Pick<UsageCostModelRow, 'provider' | 'modelId'>) => {
    setDrillDown(({ provider, modelId, ...rest }) =>
      provider === model.provider && modelId === model.modelId
        ? rest
        : { ...rest, provider: model.provider, modelId: model.modelId },
    )
  }, [])

  const toggleProject = useCallback(
    (project: Pick<UsageCostProjectRow, 'projectPath' | 'label'>) => {
      setDrillDown(({ projectPath, projectLabel: _label, ...rest }) =>
        projectPath === project.projectPath
          ? rest
          : { ...rest, projectPath: project.projectPath, projectLabel: project.label },
      )
    },
    [],
  )

  const clearDrillDown = useCallback(() => {
    setDrillDown({})
  }, [])

  return {
    query,
    drillDown,
    view: viewQuery.data ?? null,
    isLoading: viewQuery.isLoading,
    isError: viewQuery.isError,
    errorMessage: viewQuery.error ? ipcErrorMessage(viewQuery.error) : null,
    sessions: sessionsQuery.data?.sessions ?? [],
    sessionsLoading: sessionsQuery.isLoading,
    refresh,
    setRange,
    setOrigin,
    toggleDay,
    toggleModel,
    toggleProject,
    clearDrillDown,
  }
}
