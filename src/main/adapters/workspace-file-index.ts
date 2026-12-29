import type { WorkspaceFileEntry } from '@shared/types/workspace-files'
import {
  filterGitignoredWorkspacePaths,
  WORKSPACE_FILE_GLOB_IGNORES,
} from './workspace-file-ignore'
import { resolveWorkspaceProjectRoot } from './workspace-file-paths'
import { makeAsyncEventLoopSlicer } from '../utils/event-loop-slice'
import { loadFastGlob } from './fast-glob/fast-glob'

/**
 * The file name index of each project root, kept 30 s and dropped when the watcher or an entry
 * change says the tree changed. It lives beside the watcher in the Session Host (ADR 0079).
 */
const INDEX_TTL_MS = 30_000
/** Bound rebuild retries under continuous worker churn so file reads and searches still settle. */
const MAX_INDEX_GENERATION_RETRIES = 1

interface ProjectFileIndex {
  readonly expiresAt: number
  readonly entries: readonly WorkspaceFileEntry[]
}

const indexByProject = new Map<string, ProjectFileIndex>()
const indexPromiseByProject = new Map<string, Promise<ProjectFileIndex>>()
const indexGenerationByProject = new Map<string, number>()
/** Bumped when a project's index changes: every content search of that project ends. */
const contentSearchEpochByProject = new Map<string, number>()

/** The epoch a content search of `projectPath` started in; it ends once this changes. */
export function contentSearchEpoch(projectPath: string) {
  return contentSearchEpochByProject.get(projectPath) ?? 0
}

export function invalidateWorkspaceFileIndex(projectRoot: string) {
  indexGenerationByProject.set(projectRoot, (indexGenerationByProject.get(projectRoot) ?? 0) + 1)
  indexByProject.delete(projectRoot)
  indexPromiseByProject.delete(projectRoot)
  contentSearchEpochByProject.set(projectRoot, contentSearchEpoch(projectRoot) + 1)
}

async function buildProjectIndex(projectRoot: string) {
  const glob = await loadFastGlob()
  const paths = await glob('**/*', {
    cwd: projectRoot,
    ignore: WORKSPACE_FILE_GLOB_IGNORES,
    onlyFiles: true,
    followSymbolicLinks: false,
    unique: true,
    dot: true,
  })
  const filteredPaths = await filterGitignoredWorkspacePaths(projectRoot, paths, glob)
  // The Session Host's event loop runs every Run's stream: the loops give it turns, and only
  // the sort runs whole (about 20 ms for 100,000 files).
  const slice = makeAsyncEventLoopSlicer()
  const normalized: string[] = []
  for (const entry of filteredPaths) {
    const pause = slice()
    if (pause) await pause
    normalized.push(entry.replaceAll('\\', '/'))
  }
  normalized.sort((left, right) => left.localeCompare(right))
  const entries: WorkspaceFileEntry[] = []
  for (const entry of normalized) {
    const pause = slice()
    if (pause) await pause
    entries.push({ path: entry, basename: entry.slice(entry.lastIndexOf('/') + 1) })
  }
  return { entries, expiresAt: Date.now() + INDEX_TTL_MS }
}

export async function projectIndex(
  projectPath: string,
  retriesLeft = MAX_INDEX_GENERATION_RETRIES,
) {
  const projectRoot = await resolveWorkspaceProjectRoot(projectPath)
  const existing = indexByProject.get(projectRoot)
  if (existing && existing.expiresAt > Date.now()) return { projectRoot, index: existing }
  const pending = indexPromiseByProject.get(projectRoot)
  if (pending) return { projectRoot, index: await pending }
  const generation = indexGenerationByProject.get(projectRoot) ?? 0
  const promise = buildProjectIndex(projectRoot)
  indexPromiseByProject.set(projectRoot, promise)
  try {
    const index = await promise
    if ((indexGenerationByProject.get(projectRoot) ?? 0) !== generation) {
      if (retriesLeft > 0) return await projectIndex(projectRoot, retriesLeft - 1)
      // Return the freshly built snapshot without caching it stale when active churn keeps invalidating.
      return { projectRoot, index }
    }
    indexByProject.set(projectRoot, index)
    return { projectRoot, index }
  } finally {
    if (indexPromiseByProject.get(projectRoot) === promise) {
      indexPromiseByProject.delete(projectRoot)
    }
  }
}
