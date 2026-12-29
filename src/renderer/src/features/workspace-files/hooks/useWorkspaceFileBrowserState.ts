import { WORKSPACE_FILES } from '@shared/constants/resource-limits'
import { useIsFetching, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { queryKeys } from '@/queries/query-keys'
import { workspaceFilesQueryOptions } from '@/queries/workspace-files'

/** Ceiling on deferring the cold file-tree scan while the clicked file is still being read. */
const COLD_TREE_DEFER_CEILING_MS = 150

function parentDirectories(path: string) {
  const segments = path.split('/').slice(0, -1)
  const parents: string[] = []
  for (let index = 0; index < segments.length; index += 1) {
    parents.push(segments.slice(0, index + 1).join('/'))
  }
  return parents
}

export function workspaceExplorerSearch(query: string) {
  const normalized = query.trim()
  return {
    query: normalized,
    limit: normalized
      ? WORKSPACE_FILES.PICKER_RESULT_LIMIT
      : WORKSPACE_FILES.EXPLORER_RESULT_LIMIT + 1,
  }
}

export function useDeferredWorkspaceExplorerQuery(
  projectPath: string,
  currentPath: string,
  query: string,
) {
  const [deferCeilingPath, setDeferCeilingPath] = useState<string | null>(null)
  const queryClient = useQueryClient()
  const search = workspaceExplorerSearch(query)
  const normalizedQuery = query.trim().toLowerCase()
  const activeFileKey = queryKeys.workspaceFile(projectPath, currentPath)
  // Subscribe to fetching count so this component re-renders as soon as the active file settles.
  const activeFileFetchingCount = useIsFetching({ queryKey: activeFileKey })
  const activeFileStatus = queryClient.getQueryState(activeFileKey)?.status
  const activeFileSettled = activeFileStatus === 'success' || activeFileStatus === 'error'
  const waitingForActiveFile =
    currentPath.length > 0 && (activeFileFetchingCount > 0 || !activeFileSettled)
  const explorerQuery = workspaceFilesQueryOptions(projectPath, search.query, search.limit)
  const hasCachedListing = queryClient.getQueryData(explorerQuery.queryKey) !== undefined
  const deferCeilingReached = deferCeilingPath === currentPath
  const shouldDeferColdListing =
    !hasCachedListing && !normalizedQuery && waitingForActiveFile && !deferCeilingReached

  useEffect(() => {
    if (!shouldDeferColdListing) return
    const timer = window.setTimeout(
      () => setDeferCeilingPath(currentPath),
      COLD_TREE_DEFER_CEILING_MS,
    )
    return () => window.clearTimeout(timer)
  }, [currentPath, shouldDeferColdListing])

  const filesQuery = useQuery(
    workspaceFilesQueryOptions(projectPath, search.query, search.limit, {
      enabled: !shouldDeferColdListing,
    }),
  )
  return { filesQuery, normalizedQuery, isDeferringColdListing: shouldDeferColdListing }
}

export function useExpandedWorkspaceDirectories(currentPath: string) {
  const [expandedState, setExpandedState] = useState<{
    readonly path: string
    readonly dirs: ReadonlySet<string>
  }>(() => ({
    path: currentPath,
    dirs: new Set(parentDirectories(currentPath)),
  }))

  const expanded =
    expandedState.path === currentPath
      ? expandedState.dirs
      : new Set([...expandedState.dirs, ...parentDirectories(currentPath)])

  function toggleDirectory(path: string) {
    setExpandedState((current) => {
      const base =
        current.path === currentPath
          ? current.dirs
          : new Set([...current.dirs, ...parentDirectories(currentPath)])
      const next = new Set(base)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return { path: currentPath, dirs: next }
    })
  }

  return { expanded, toggleDirectory }
}
