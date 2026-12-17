import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import { platformPath, runPlatformEffect } from '../../platform/platform-services'
import { nulSeparatedEntries, streamGit } from '../../adapters/git/stream-git'
import { createLogger } from '../../logger'
import { runGit } from './shared'
import { EXCLUSION_LIMIT, englishGitMessages, filesOfFailedFilter } from './repository-root'
import {
  GIT_LITERAL_PATHS,
  GIT_RAW_PATHS,
  SCRATCH_INDEX_CONFIG,
  UNTRACKED_NUMSTAT_OPTIONS,
} from './status-constants'
import { parseNumstat } from './status-parse'
import { fileSizeBytes, withFileSystem } from '../../platform/platform-file-errors'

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
/** `add` without `--sparse` (Git before 2.34) exits 1 after adding the files inside the cone. */
const OUTSIDE_SPARSE_CHECKOUT = /outside of your sparse-checkout definition/u
/** Line counts tried: once, then after leaving out what made each failed attempt fail. */
const COUNT_ATTEMPTS = 3
function scratchIndexEnv(index: string) {
  return { GIT_INDEX_FILE: index, ...englishGitMessages() }
}

export interface UntrackedFile {
  readonly path: string
  readonly size: number
}

function readableEntry(fs: FileSystem.FileSystem, path: Path.Path, root: string, entry: string) {
  return Effect.gen(function* () {
    const file = path.join(root, entry)
    const details = yield* fs.lstat(file).pipe(Effect.orElseSucceed(() => null))
    if (details === null) return null
    const found: UntrackedFile = { path: entry, size: fileSizeBytes(details) }
    if (details.type === 'SymbolicLink') return found
    if (details.type !== 'File') return null
    const mayRead = yield* fs.access(file, { readable: true }).pipe(
      Effect.as(true),
      Effect.orElseSucceed(() => false),
    )
    return mayRead ? found : null
  })
}

/**
 * Which of the repository-relative `paths` Git can read now, in their order: a symlink, or a
 * regular file the Host may open. The others went away or may not be opened (a file written by
 * Docker or sudo), and one of those would end `git diff` with "cannot hash".
 */
export async function inspectUntrackedFiles(root: string, paths: readonly string[]) {
  const readable: UntrackedFile[] = []
  const unreadable: string[] = []
  const found = await runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      return yield* Effect.forEach(paths, (entry) => readableEntry(fs, path, root, entry), {
        concurrency: STAT_BATCH_SIZE,
      })
    }),
  )
  for (const [index, entry] of paths.entries()) {
    const file = found[index]
    if (file) readable.push(file)
    else unreadable.push(entry)
  }
  return { readable, unreadable }
}

async function indexWritten(index: string) {
  return withFileSystem((fs) => fs.access(index)).then(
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
      { env: scratchIndexEnv(index), input: attempt.join('\0') },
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
    return read(scratchIndexEnv(index))
  })
}

/** Runs `read` with the path of a scratch index in a folder of its own, removed afterwards. */
async function withScratchIndex<T>(read: (index: string) => Promise<T | null>) {
  const scratch = await withFileSystem((fs) =>
    fs.makeTempDirectory({ prefix: 'openwaggle-diff-index-' }),
  ).catch((error: unknown) => {
    logger.warn('Could not create a scratch index folder', { error: String(error) })
    return null
  })
  if (scratch === null) return null
  try {
    return await read(platformPath().join(scratch, 'index'))
  } finally {
    await withFileSystem((fs) => fs.remove(scratch, { recursive: true, force: true })).catch(
      () => undefined,
    )
  }
}

function literalExclusion(entry: string) {
  return `:(exclude,literal)${entry}`
}

/**
 * Pathspecs that leave out what made a count fail: the files of a required clean filter that
 * failed (git-lfs missing on the Host), or else the files the Host may not read. Literal paths,
 * since `add` takes `:(attr:…)` only from Git 2.44.
 */
async function exclusionsAfter(root: string, stderr: string, files: readonly string[]) {
  const filtered = await filesOfFailedFilter(root, stderr, files)
  const left =
    filtered.size > 0 ? [...filtered] : (await inspectUntrackedFiles(root, files)).unreadable
  return left.map(literalExclusion)
}

/**
 * Seeds the scratch index with a copy of the repository's index, whose stat data lets Git pass
 * over unchanged tracked files (20,000 of them: 64 ms against 314 ms). A failed copy falls back to
 * `read-tree HEAD` (`--empty` before the first commit): slower, the same answer. Null once seeded.
 */
async function seedScratchIndex(
  root: string,
  index: string,
  env: Readonly<Record<string, string>>,
) {
  const located = await runGit(root, ['rev-parse', '--git-path', 'index'])
  const source = located.code === 0 ? platformPath().resolve(root, located.stdout.trim()) : null
  if (
    source !== null &&
    (await withFileSystem((fs) => fs.copyFile(source, index)).then(
      () => true,
      () => false,
    ))
  ) {
    return null
  }
  const seeded = await runGit(root, [...SCRATCH_INDEX_CONFIG, 'read-tree', 'HEAD'], { env })
  if (seeded.code === 0) return null
  const emptied = await runGit(root, [...SCRATCH_INDEX_CONFIG, 'read-tree', '--empty'], { env })
  return emptied.code === 0 ? null : emptied
}

/**
 * The numstat of a seeded scratch index with every untracked file but `exclusions` added by `add
 * --intent-to-add --all`: one walk of the tree, where a pathspec per file made Git match every file
 * against every pathspec (20,000 files: 5.8 s against 0.6 s). The pathspecs go on stdin, so no
 * number of them passes the argument limit. The numstat shows only the added files
 * (`--diff-filter=A`), and without `diff.autoRefreshIndex` it reads no tracked file whose stat data
 * changed, so a tracked file under a failed filter does not end the count.
 */
async function seededNumstat(root: string, index: string, exclusions: readonly string[]) {
  const env = scratchIndexEnv(index)
  const unseeded = await seedScratchIndex(root, index, env)
  if (unseeded !== null) return unseeded
  const addAll = (sparse: boolean) =>
    runGit(
      root,
      [
        ...SCRATCH_INDEX_CONFIG,
        'add',
        ...(sparse ? ['--sparse'] : []),
        '--intent-to-add',
        '--all',
        '--pathspec-from-file=-',
        '--pathspec-file-nul',
      ],
      { env, input: [':/', ...exclusions].join('\0') },
    )
  let added = await addAll(true)
  if (added.code !== 0 && UNKNOWN_SPARSE_OPTION.test(added.stderr)) added = await addAll(false)
  if (added.code !== 0 && !OUTSIDE_SPARSE_CHECKOUT.test(added.stderr)) return added
  return runGit(
    root,
    [
      ...GIT_RAW_PATHS,
      ...SCRATCH_INDEX_CONFIG,
      '-c',
      'diff.autoRefreshIndex=false',
      'diff',
      ...UNTRACKED_NUMSTAT_OPTIONS,
      '--no-renames',
      '--no-relative',
      '--diff-filter=A',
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
    if (exclusions.size > EXCLUSION_LIMIT) {
      failure = `More than ${String(EXCLUSION_LIMIT)} paths to leave out`
      break
    }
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
