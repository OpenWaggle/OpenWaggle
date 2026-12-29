import { queryOptions } from '@tanstack/react-query'
import { api } from '@/shared/lib/ipc'
import { queryKeys } from './query-keys'

const FILE_INDEX_STALE_TIME_MS = 30_000

export function workspaceFilesQueryOptions(
  projectPath: string | null,
  query: string,
  limit: number,
  options?: { readonly enabled?: boolean },
) {
  return queryOptions({
    queryKey: queryKeys.workspaceFiles(projectPath, query, limit),
    enabled: projectPath !== null && (options?.enabled ?? true),
    staleTime: FILE_INDEX_STALE_TIME_MS,
    queryFn: async () => {
      if (!projectPath) throw new Error('Select a project to search files.')
      const files = await api.searchWorkspaceFiles(projectPath, query, limit)
      // The Files panel says why it lists nothing: the Session's folder no longer exists.
      // The answer for a gone folder is the only one that is not a list.
      if (!Array.isArray(files)) throw new Error(files.message)
      return files
    },
  })
}

export function workspaceContentQueryOptions(
  projectPath: string | null,
  query: string,
  limit: number,
) {
  return queryOptions({
    queryKey: queryKeys.workspaceContent(projectPath, query, limit),
    enabled: projectPath !== null && query.trim().length > 0,
    queryFn: () => {
      if (!projectPath) throw new Error('Select a project to search file contents.')
      return api.searchWorkspaceContent(projectPath, query, limit)
    },
  })
}

export function workspaceFileQueryOptions(projectPath: string | null, relativePath: string | null) {
  return queryOptions({
    queryKey: queryKeys.workspaceFile(projectPath, relativePath),
    enabled: projectPath !== null && relativePath !== null,
    queryFn: async () => {
      if (!projectPath || !relativePath) throw new Error('A project file is required.')
      const file = await api.readWorkspaceFile(projectPath, relativePath)
      // The file pane says why it shows nothing: the Session's folder no longer exists.
      // Every file read carries `previewKind`; the answer for a gone folder does not.
      if (!('previewKind' in file)) throw new Error(file.message)
      return file
    },
  })
}
