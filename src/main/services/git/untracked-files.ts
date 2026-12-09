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

const logger = createLogger('untracked-files')
const STAT_BATCH_SIZE = 64
/** Adds tried: with `--sparse`, without it on a Git older than 2.34, then once more after a file went away. */
const ADD_ATTEMPTS = 3
const UNKNOWN_SPARSE_OPTION = /unknown option.*sparse/u
/** Git's message when a required clean filter failed, as with git-lfs missing on the Host. */
const FAILED_CLEAN_FILTER = /clean filter '([^']+)' failed/u
/** Line counts tried: once, then after leaving out what made each failed attempt fail. */
const COUNT_ATTEMPTS = 3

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
  return withScratchIndex(async (index) => {
    if (!(await addIntentToAdd(root, index, paths))) return null
    return read({ GIT_INDEX_FILE: index })
  })
}

/** Runs `read` with the path of a scratch index in a folder of its own, removed afterwards. */
async function withScratchIndex<T>(read: (index: string) => Promise<T | null>) {
  const scratch = await mkdtemp(path.join(tmpdir(), 'openwaggle-diff-index-')).catch(
    (error: unknown) => {
      logger.warn('Could not create a scratch index folder', { error: String(error) })
      return null
    },
  )
  if (scratch === null) return null
  try {
    return await read(path.join(scratch, 'index'))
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
  const count = (files: readonly string[]) =>
    withIntentToAddIndex(root, files, (env) =>
      runGit(
        root,
        [...GIT_RAW_PATHS, ...SCRATCH_INDEX_CONFIG, 'diff', '--numstat', '-z', '--no-renames'],
        { env },
      ),
    )
  const files = readable.map((file) => file.path)
  let counted = await count(files)
  const filtered = counted?.code ? await filesOfFailedFilter(root, counted.stderr, files) : null
  if (filtered?.size) counted = await count(files.filter((entry) => !filtered.has(entry)))
  if (counted === null) return null
  if (counted.code !== 0) {
    logger.warn('Could not count the lines of untracked files', { stderr: counted.stderr.trim() })
    return null
  }
  return parseNumstat(counted.stdout)
}

/** `git check-attr -z` answers three fields a path: the path, the attribute and its value. */
const CHECK_ATTR_FIELDS = 3

/**
 * The files among `paths` that use the required clean filter whose failure `stderr` reports (as
 * with git-lfs missing on the Host); none when it reports none. Git stops at the first such file,
 * so the caller leaves them all out and tries once more.
 */
export async function filesOfFailedFilter(root: string, stderr: string, paths: readonly string[]) {
  const filter = FAILED_CLEAN_FILTER.exec(stderr)?.[1]
  const matched = new Set<string>()
  if (filter === undefined || paths.length === 0) return matched
  const checked = await runGit(root, ['check-attr', '-z', '--stdin', 'filter'], {
    input: paths.join('\0'),
  })
  if (checked.code !== 0) return matched
  const fields = checked.stdout.split('\0')
  for (let start = 0; start + CHECK_ATTR_FIELDS <= fields.length; start += CHECK_ATTR_FIELDS) {
    const [entry, , value] = fields.slice(start, start + CHECK_ATTR_FIELDS)
    if (entry !== undefined && value === filter) matched.add(entry)
  }
  return matched
}

function literalExclusion(entry: string) {
  return `:(exclude,literal)${entry}`
}

/**
 * Pathspecs that leave out what made a count fail: the files of a required clean filter that
 * failed (git-lfs missing on the Host), or else the files the Host may not read.
 */
async function exclusionsAfter(root: string, stderr: string, files: readonly string[]) {
  const filter = FAILED_CLEAN_FILTER.exec(stderr)?.[1]
  if (filter !== undefined) return [`:(exclude,attr:filter=${filter})`]
  return (await inspectUntrackedFiles(root, files)).unreadable.map(literalExclusion)
}

/**
 * The numstat of a scratch index seeded from HEAD (empty before the first commit), so tracked files
 * keep their identity, with every untracked file but `exclusions` added by `add --intent-to-add
 * --all`: one walk of the tree, where a pathspec per file made Git match every file against every
 * pathspec (20,000 files: 5.8 s against 0.6 s).
 */
async function seededNumstat(root: string, index: string, exclusions: readonly string[]) {
  const env = { GIT_INDEX_FILE: index }
  const seeded = await runGit(root, [...SCRATCH_INDEX_CONFIG, 'read-tree', 'HEAD'], { env })
  if (seeded.code !== 0) {
    const emptied = await runGit(root, [...SCRATCH_INDEX_CONFIG, 'read-tree', '--empty'], { env })
    if (emptied.code !== 0) return emptied
  }
  const addAll = (sparse: boolean) =>
    runGit(
      root,
      [
        ...SCRATCH_INDEX_CONFIG,
        'add',
        ...(sparse ? ['--sparse'] : []),
        '--intent-to-add',
        '--all',
        '--',
        ':/',
        ...exclusions,
      ],
      { env },
    )
  let added = await addAll(true)
  if (added.code !== 0 && UNKNOWN_SPARSE_OPTION.test(added.stderr)) added = await addAll(false)
  // Outside a sparse checkout's cone Git can exit 1 and still write the index.
  if (added.code !== 0 && !(await indexWritten(index))) return added
  return runGit(
    root,
    [
      ...GIT_RAW_PATHS,
      ...SCRATCH_INDEX_CONFIG,
      'diff',
      '--numstat',
      '-z',
      '--no-renames',
      '--no-relative',
    ],
    { env },
  )
}

/**
 * Line counts of every listed untracked file (`untracked`, from `listUntrackedFiles`), for Status:
 * its cost grows with the files, as on main. A nested repository is left out (one with no commit
 * ended the whole count with "does not have a commit checked out"), and a failed count is tried
 * again without the files that made it fail, so one file never zeroes the others. Null, logged,
 * when Git could not count them.
 */
export async function countAllUntrackedLines(root: string, untracked: readonly string[]) {
  const files = untracked.filter((entry) => !entry.endsWith('/'))
  if (files.length === 0) return new Map<string, { additions: number; deletions: number }>()
  const exclusions = new Set(untracked.filter((entry) => entry.endsWith('/')).map(literalExclusion))
  let failure = ''
  for (let attempt = 0; attempt < COUNT_ATTEMPTS; attempt += 1) {
    const counted = await withScratchIndex((index) => seededNumstat(root, index, [...exclusions]))
    if (counted === null) return null
    if (counted.code === 0) {
      const listed = new Set(files)
      return new Map([...parseNumstat(counted.stdout)].filter(([entry]) => listed.has(entry)))
    }
    failure = counted.stderr.trim()
    const more = (await exclusionsAfter(root, failure, files)).filter(
      (exclusion) => !exclusions.has(exclusion),
    )
    if (more.length === 0) break
    for (const exclusion of more) exclusions.add(exclusion)
  }
  logger.warn('Could not count the lines of untracked files', { failure })
  return null
}
