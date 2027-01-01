import { decodeUnknownOrThrow } from '@shared/schema'
import { projectIconSchema } from '@shared/schemas/project-icon'
import { queryOptions } from '@tanstack/react-query'
import { api } from '@/shared/lib/ipc'
import { queryKeys } from './query-keys'

/**
 * The image that stands for a project (`project-icon:get`). The answer is cached here per project
 * path for the life of the window, and read again once it is older than the query client's stale
 * time, which is when the New session picker opens or the project list shows a path again.
 * A read that fails leaves the project's monogram.
 */
export function projectIconQueryOptions(projectPath: string) {
  return queryOptions({
    queryKey: queryKeys.projectIcon(projectPath),
    queryFn: async () =>
      decodeUnknownOrThrow(projectIconSchema, await api.getProjectIcon(projectPath)),
  })
}
