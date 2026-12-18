import { platformPath } from '../../platform/platform-services'
import type { GitCommitFailure } from '@shared/types/git'
import { runGit } from './shared'
import { GIT_RAW_PATHS } from './status-constants'
import { parsePorcelain } from './status-parse'
import { failureCode, withFileSystem } from '../../platform/platform-file-errors'

interface SelectedRename {
  readonly from: string
  readonly to: string
  /** Whether anything still sits at the source path. */
  readonly sourceOccupied: boolean
}

type PathOccupancyResult =
  | { readonly ok: true; readonly occupied: boolean }
  | { readonly ok: false; readonly error: unknown }

type CommitPathSelectionResult =
  | { readonly ok: true; readonly paths: readonly string[] }
  | { readonly ok: false; readonly failure: GitCommitFailure }

/**
 * Expand selected rename targets to include deleted source paths.
 *
 * Git pathspec commits need both sides of a rename. We inspect the working tree here instead of relying on
 * callers to understand that detail. If something now occupies the old path, we leave it out so the commit
 * cannot include a replacement file that the user did not select.
 */
export async function resolveSelectedCommitPaths(projectPath: string, paths: readonly string[]) {
  if (paths.length === 0) {
    const result: CommitPathSelectionResult = { ok: true, paths }
    return result
  }

  const renameResult = await resolveSelectedRenames(projectPath, paths)
  if (!renameResult.ok) return renameResult
  const result: CommitPathSelectionResult = {
    ok: true,
    paths: expandRenameSources(paths, renameResult.renames),
  }
  return result
}

/** The renames among the selected paths, read from the working tree rather than trusted from the caller. */
async function resolveSelectedRenames(projectPath: string, paths: readonly string[]) {
  const status = await runGit(projectPath, [
    ...GIT_RAW_PATHS,
    'status',
    '--porcelain=v1',
    '-z',
    '--untracked-files=all',
  ])
  if (status.code !== 0) {
    const detail = status.stderr.trim()
    const result:
      | { readonly ok: true; readonly renames: readonly SelectedRename[] }
      | { readonly ok: false; readonly failure: GitCommitFailure } = {
      ok: false,
      failure: {
        ok: false,
        code: 'unknown',
        message: detail
          ? `Could not inspect selected Git paths: ${detail}`
          : 'Could not inspect selected Git paths.',
      },
    }
    return result
  }

  const selected = new Set(paths)
  const pairs: { from: string; to: string }[] = []
  for (const file of parsePorcelain(status.stdout)) {
    if (file.renamedFrom !== undefined && selected.has(file.path)) {
      pairs.push({ from: file.renamedFrom, to: file.path })
    }
  }
  const inspected = await Promise.all(
    pairs.map(async (pair) => ({
      pair,
      occupancy: await inspectPathOccupancy(platformPath().join(projectPath, pair.from)),
    })),
  )
  const renames: SelectedRename[] = []
  for (const entry of inspected) {
    if (!entry.occupancy.ok) {
      const result:
        | { readonly ok: true; readonly renames: readonly SelectedRename[] }
        | { readonly ok: false; readonly failure: GitCommitFailure } = {
        ok: false,
        failure: {
          ok: false,
          code: 'unknown',
          message: `Could not inspect selected rename source "${entry.pair.from}": ${describeFileSystemError(entry.occupancy.error)}.`,
        },
      }
      return result
    }
    renames.push({ ...entry.pair, sourceOccupied: entry.occupancy.occupied })
  }
  const result:
    | { readonly ok: true; readonly renames: readonly SelectedRename[] }
    | { readonly ok: false; readonly failure: GitCommitFailure } = { ok: true, renames }
  return result
}

function expandRenameSources(paths: readonly string[], renames: readonly SelectedRename[]) {
  if (renames.length === 0) return paths

  const selected = new Set(paths)
  for (const rename of renames) {
    if (!rename.sourceOccupied) selected.add(rename.from)
  }
  return [...selected]
}

function fileSystemErrorCode(error: unknown) {
  return failureCode(error) ?? null
}

function describeFileSystemError(error: unknown) {
  const code = fileSystemErrorCode(error)
  if (code) return code
  return error instanceof Error ? error.message : 'unknown filesystem error'
}

/** Check whether anything sits at this path without following broken symlinks. */
async function inspectPathOccupancy(absolutePath: string) {
  try {
    await withFileSystem((fs) => fs.lstat(absolutePath))
    return { ok: true, occupied: true } satisfies PathOccupancyResult
  } catch (error) {
    const code = fileSystemErrorCode(error)
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return { ok: true, occupied: false } satisfies PathOccupancyResult
    }
    return { ok: false, error } satisfies PathOccupancyResult
  }
}
