import type { WorkspaceFileEntry } from '@shared/types/workspace-files'

const MISSING_FILE_ERROR_PATTERN = /\bENOENT\b|no such file or directory/iu

function normalizeRequestedPath(requestedPath: string) {
  return requestedPath
    .trim()
    .replaceAll('\\', '/')
    .replace(/^(?:\.\/)+/u, '')
    .replace(/^\/+|\/+$/gu, '')
}

function pathDepth(relativePath: string) {
  let depth = 0
  for (const character of relativePath) {
    if (character === '/') depth += 1
  }
  return depth
}

function compareWorkspaceFileCandidates(left: WorkspaceFileEntry, right: WorkspaceFileEntry) {
  return pathDepth(left.path) - pathDepth(right.path) || left.path.localeCompare(right.path)
}

/**
 * Whether a `readWorkspaceFile` failure indicates a missing relative path that may resolve via
 * the workspace file index (e.g. a bare filename like `foo.ts:42` or a partial suffix path).
 * Folder-missing answers, permission failures, and binary/size errors return false.
 */
export function isMissingWorkspaceFileError(error: unknown) {
  if (error instanceof Error) return MISSING_FILE_ERROR_PATTERN.test(error.message)
  return typeof error === 'string' && MISSING_FILE_ERROR_PATTERN.test(error)
}

/** The basename query sent to `searchWorkspaceFiles` so exact basename hits score first. */
export function workspaceFileResolutionQuery(requestedPath: string) {
  const normalized = normalizeRequestedPath(requestedPath)
  const slashIndex = normalized.lastIndexOf('/')
  return slashIndex >= 0 ? normalized.slice(slashIndex + 1) : normalized
}

/**
 * Exact path-suffix matches for a bare filename or partial relative path mentioned in chat.
 * Prefers case-sensitive matches, falling back to case-insensitive matches when none match case.
 */
export function matchWorkspaceFileCandidates(
  entries: readonly WorkspaceFileEntry[],
  requestedPath: string,
) {
  const target = normalizeRequestedPath(requestedPath)
  if (!target) return []
  const suffix = `/${target}`
  const exact = entries.filter((entry) => entry.path === target || entry.path.endsWith(suffix))
  if (exact.length > 0) return [...exact].sort(compareWorkspaceFileCandidates)

  const lowerTarget = target.toLowerCase()
  const lowerSuffix = `/${lowerTarget}`
  return entries
    .filter((entry) => {
      const lowerPath = entry.path.toLowerCase()
      return lowerPath === lowerTarget || lowerPath.endsWith(lowerSuffix)
    })
    .sort(compareWorkspaceFileCandidates)
}
