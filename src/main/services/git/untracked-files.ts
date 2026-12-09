import { access, constants, lstat, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { nulSeparatedEntries, streamGit } from '../../adapters/git/stream-git'
import { createLogger } from '../../logger'
import { runGit } from './shared'
import { GIT_LITERAL_PATHS, GIT_RAW_PATHS } from './status-constants'
import { parseNumstat } from './status-parse'

/**
 * The untracked files of `projectPath`'s repository that Git does not ignore, repository-relative,
 * in Git's order: what Status counts, the Changes panel lists and Revert all deletes. A nested
 * repository is one entry ending in `/`, since Git does not look into it. Keeps the first `limit`
 * paths and counts every one. Read as Git writes it, with no buffer limit, under the Git read
 * bounds. Null when Git could not list them.
 */
export async function listUntrackedFiles(projectPath: string, limit = Number.POSITIVE_INFINITY) {
  const paths: string[] = []
  let total = 0
  const entries = nulSeparatedEntries((entry) => {
    total += 1
    if (paths.length < limit) paths.push(entry)
  })
  const result = await streamGit(
    projectPath,
    [
      ...GIT_RAW_PATHS,
      'ls-files',
      '--others',
      '--exclude-standard',
      '--full-name',
      '-z',
      '--',
      ':/',
    ],
    (chunk) => entries.push(chunk),
  )
  entries.end()
  return result.code === 0 ? { paths, total } : null
}

const logger = createLogger('untracked-intent-index')
const STAT_BATCH_SIZE = 64
/** Adds tried: with `--sparse`, without it on a Git older than 2.34, then once more after a file went away. */
const ADD_ATTEMPTS = 3
const UNKNOWN_SPARSE_OPTION = /unknown option.*sparse/u

/**
 * A scratch index is written by `git add` and read by `git diff` only. With `core.splitIndex` each
 * write would also leave a `sharedindex.<hash>` in the repository's `.git`.
 */
export const SCRATCH_INDEX_CONFIG = ['-c', 'core.splitIndex=false'] as const

export interface UntrackedFile {
  readonly path: string
  readonly size: number
}

async function readableEntry(root: string, entry: string) {
  const file = path.join(root, entry)
  const details = await lstat(file).catch(() => null)
  if (details === null) return null
  if (details.isSymbolicLink()) return { path: entry, size: details.size }
  if (!details.isFile()) return null
  const mayRead = await access(file, constants.R_OK).then(
    () => true,
    () => false,
  )
  return mayRead ? { path: entry, size: details.size } : null
}

/**
 * Which of the repository-relative `paths` Git can read now, in their order: a symlink, or a
 * regular file the Host may open. The others went away or may not be opened (a file written by
 * Docker or sudo), and one of those would end `git diff` with "cannot hash".
 */
export async function inspectUntrackedFiles(root: string, paths: readonly string[]) {
  const readable: UntrackedFile[] = []
  const unreadable: string[] = []
  for (let start = 0; start < paths.length; start += STAT_BATCH_SIZE) {
    const batch = paths.slice(start, start + STAT_BATCH_SIZE)
    const found = await Promise.all(batch.map((entry) => readableEntry(root, entry)))
    for (const [index, entry] of batch.entries()) {
      const file = found[index]
      if (file) readable.push(file)
      else unreadable.push(entry)
    }
  }
  return { readable, unreadable }
}

async function indexWritten(index: string) {
  return access(index).then(
    () => true,
    () => false,
  )
}

/** Adds `paths` to the empty scratch index as intent-to-add entries; false when nothing was written. */
async function addIntentToAdd(root: string, index: string, paths: readonly string[]) {
  let attempt = paths
  let sparse = true
  let refreshed = false
  let failure = ''
  for (let tries = 0; tries < ADD_ATTEMPTS && attempt.length > 0; tries += 1) {
    const added = await runGit(
      root,
      [
        ...SCRATCH_INDEX_CONFIG,
        ...GIT_LITERAL_PATHS,
        'add',
        ...(sparse ? ['--sparse'] : []),
        '--intent-to-add',
        '--pathspec-from-file=-',
        '--pathspec-file-nul',
      ],
      { env: { GIT_INDEX_FILE: index }, input: attempt.join('\0') },
    )
    // Outside a sparse checkout's cone, or with a path Git refused, it can exit 1 and still write.
    if (added.code === 0 || (await indexWritten(index))) return true
    failure = added.stderr.trim()
    if (sparse && UNKNOWN_SPARSE_OPTION.test(failure)) {
      sparse = false
      continue
    }
    // "pathspec did not match": a file went away since it was looked at.
    if (refreshed) break
    refreshed = true
    attempt = (await inspectUntrackedFiles(root, attempt)).readable.map((file) => file.path)
  }
  if (attempt.length > 0) {
    logger.warn('Could not add untracked files to a scratch index', { failure })
  }
  return false
}

/**
 * Runs `read` with a scratch index that holds only an intent-to-add entry for each of `paths`, so
 * `git diff` (the index against the working tree) shows exactly those files as new ones. The
 * repository's own index is neither read nor written. Null, logged, when no scratch index could
 * be made or Git added none of the files; the caller then has none of them shown.
 */
export async function withIntentToAddIndex<T>(
  root: string,
  paths: readonly string[],
  read: (env: Readonly<Record<string, string>>) => Promise<T>,
) {
  const scratch = await mkdtemp(path.join(tmpdir(), 'openwaggle-diff-index-')).catch(
    (error: unknown) => {
      logger.warn('Could not create a scratch index folder', { error: String(error) })
      return null
    },
  )
  if (scratch === null) return null
  try {
    const index = path.join(scratch, 'index')
    if (!(await addIntentToAdd(root, index, paths))) return null
    return await read({ GIT_INDEX_FILE: index })
  } finally {
    await rm(scratch, { recursive: true, force: true }).catch(() => undefined)
  }
}

/**
 * Added lines Git counts for each untracked file it can read, as `git diff --numstat` does: a
 * binary file counts 0. What Status adds to its totals, and what a row without content shows.
 * Null when Git could not count them.
 */
export async function untrackedLineCounts(root: string, paths: readonly string[]) {
  const { readable } = await inspectUntrackedFiles(root, paths)
  if (readable.length === 0) return new Map<string, { additions: number; deletions: number }>()
  const counted = await withIntentToAddIndex(
    root,
    readable.map((file) => file.path),
    (env) =>
      runGit(
        root,
        [...GIT_RAW_PATHS, ...SCRATCH_INDEX_CONFIG, 'diff', '--numstat', '-z', '--no-renames'],
        { env },
      ),
  )
  if (counted === null) return null
  if (counted.code !== 0) {
    logger.warn('Could not count the lines of untracked files', { stderr: counted.stderr.trim() })
    return null
  }
  return parseNumstat(counted.stdout)
}
