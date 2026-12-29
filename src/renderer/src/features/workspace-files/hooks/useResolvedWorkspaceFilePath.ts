import { WORKSPACE_FILES } from '@shared/constants/resource-limits'
import type { WorkspaceFileEntry } from '@shared/types/workspace-files'
import { queryOptions, useQuery } from '@tanstack/react-query'
import { workspaceFileQueryOptions } from '@/queries/workspace-files'
import { api } from '@/shared/lib/ipc'
import {
  isMissingWorkspaceFileError,
  matchWorkspaceFileCandidates,
  workspaceFileResolutionQuery,
} from '../lib/resolve-workspace-file-path'

function workspaceFileResolutionQueryOptions(
  projectPath: string | null,
  relativePath: string,
  enabled: boolean,
) {
  return queryOptions({
    queryKey: ['workspaceFileResolution', projectPath, relativePath] as const,
    enabled: enabled && projectPath !== null,
    staleTime: 0,
    queryFn: async () => {
      if (!projectPath) return []
      const files = await api.searchWorkspaceFiles(
        projectPath,
        workspaceFileResolutionQuery(relativePath),
        WORKSPACE_FILES.PICKER_RESULT_LIMIT,
      )
      if (!Array.isArray(files)) return []
      return matchWorkspaceFileCandidates(files, relativePath)
    },
  })
}

/**
 * Resolves a missing bare/partial file path (e.g. `change-request-snapshot-follower.ts:93` from
 * chat) against the workspace file index without re-navigating in an effect. Exact paths stay on
 * the direct read path and never enable the fallback search.
 */
export function useResolvedWorkspaceFilePath(projectPath: string | null, relativePath: string) {
  const initialQuery = useQuery(workspaceFileQueryOptions(projectPath, relativePath))
  const shouldResolveMissing =
    projectPath !== null &&
    initialQuery.error !== null &&
    isMissingWorkspaceFileError(initialQuery.error)
  const resolutionQuery = useQuery(
    workspaceFileResolutionQueryOptions(projectPath, relativePath, shouldResolveMissing),
  )
  const matches = shouldResolveMissing ? (resolutionQuery.data ?? null) : null
  const uniqueMatch = matches?.length === 1 ? matches[0]?.path : undefined
  const ambiguousMatches: readonly WorkspaceFileEntry[] | null =
    matches && matches.length > 1 ? matches : null
  return {
    effectivePath: uniqueMatch ?? relativePath,
    resolving: shouldResolveMissing && resolutionQuery.isLoading,
    ambiguousMatches,
  }
}
