import { runGit } from '../../adapters/git/run-git'
import { nulSeparatedEntries, streamGit } from '../../adapters/git/stream-git'
import { readEnvironmentVariables } from '../../env'
import { GIT_RAW_PATHS } from './status-constants'

/** Git's message when a required clean filter failed, as with git-lfs missing on the Host. */
const FAILED_CLEAN_FILTER = /clean filter '([^']+)' failed/u
/**
 * Paths a count or diff leaves out (nested repositories, unreadable files, a failed filter's
 * files): Git matches every walked file against each one. Past it the read keeps its failure.
 */
export const EXCLUSION_LIMIT = 1_000
/*
 * A diff's exclusion pathspecs are arguments, and past a command line's cap Node's spawn throws.
 * Past these the read keeps its failure.
 */
/**
 * UTF-16 characters on Windows, one separator each: it caps a whole command line at 32,767, and
 * the rest is left for Git's path and the diff's other arguments.
 */
const WINDOWS_EXCLUSION_CHARACTERS = 24_576
/**
 * Bytes elsewhere: macOS caps arguments and environment together at 1,048,576 (ARG_MAX), half of
 * it left for the environment; Linux allows a quarter of the stack limit (2 MiB by default), and
 * 131,072 for one argument, more than a path on disk can take.
 */
const POSIX_EXCLUSION_BYTES = 524_288
/** What each argument costs besides its text outside Windows: its NUL and its pointer. */
const POSIX_ARGUMENT_OVERHEAD_BYTES = 9

/** Whether `pathspecs` fit the command line of `platform` with room for the rest. */
export function exclusionsFitCommandLine(
  pathspecs: readonly string[],
  platform: NodeJS.Platform = process.platform,
) {
  if (platform === 'win32') {
    const characters = pathspecs.reduce((total, spec) => total + spec.length + 1, 0)
    return characters <= WINDOWS_EXCLUSION_CHARACTERS
  }
  const bytes = pathspecs.reduce(
    (total, spec) => total + Buffer.byteLength(spec) + POSIX_ARGUMENT_OVERHEAD_BYTES,
    0,
  )
  return bytes <= POSIX_EXCLUSION_BYTES
}

/**
 * Git's messages in English whatever the person's locale, for the stderr matched here, with
 * `LC_ALL` emptied and `LC_MESSAGES=C` (gettext ignores `LANGUAGE` when that is `C`). `LC_ALL=C`
 * would also change a text converter's character set: emptied, the set comes from `LC_CTYPE` or
 * `LANG`, so the Host's own `LC_ALL` is passed on as `LC_CTYPE` when it was the set's source.
 */
export function englishGitMessages() {
  const { LC_ALL } = readEnvironmentVariables(['LC_ALL'])
  const characterSet = LC_ALL === undefined ? {} : { LC_CTYPE: LC_ALL }
  return { LC_ALL: '', LC_MESSAGES: 'C', ...characterSet }
}

/**
 * The repository root that a whole-repository mutation will actually affect.
 *
 * Revert all is deliberately re-based onto the root and uses whole-repository pathspecs, so when
 * the user opened a subdirectory (normal in a monorepo) it discards tracked changes and deletes
 * untracked files they never had in view. The confirmation has to be able to say that.
 */
export async function resolveRepositoryRoot(projectPath: string) {
  const result = await runGit(projectPath, ['rev-parse', '--show-toplevel'])
  if (result.code !== 0) return null
  const root = result.stdout.replace(/\r?\n$/, '').trim()
  return root.length > 0 ? root : null
}

/**
 * Whether the repository's effective `status.showUntrackedFiles` is `no`: then untracked files are
 * not part of what OpenWaggle shows or acts on there (the Changes tree, Status, Stage all, Revert
 * all), and nothing walks them. Read through Git, so includes, the worktree config, the global
 * config and every value Git takes as `no` (`false`, `off`, `0`, empty) follow Git's own rules:
 * `--type=bool` prints `false` exactly for those, and fails on `normal` and `all`.
 */
export async function untrackedFilesHidden(projectPath: string) {
  const setting = await runGit(projectPath, [
    'config',
    '--type=bool',
    '--get',
    'status.showUntrackedFiles',
  ])
  return setting.code === 0 && setting.stdout.trim() === 'false'
}

/** `diff.ignoreSubmodules` values under which `git status` already hides untracked content. */
const HIDES_UNTRACKED_CONTENT = new Set(['untracked', 'dirty', 'all'])

/**
 * How submodules are compared, as `git status` compares them: by the person's
 * `diff.ignoreSubmodules`, which both commands honour. Unset, `git diff` still hides a submodule
 * whose only change is untracked content while `git status` lists it, so `none` is set. When
 * `status.showUntrackedFiles=no` (`untrackedHidden`), `git status` hides that submodule under any
 * value, while `git diff` lists it under `none` (set or unset here), so `untracked` is set unless
 * the value already hides more. As config, not the flag, it still yields to
 * `submodule.<name>.ignore`.
 */
export async function submoduleDiffConfig(projectPath: string, untrackedHidden: boolean) {
  const read = await runGit(projectPath, ['config', '--get', 'diff.ignoreSubmodules'])
  const configured = read.code === 0 ? read.stdout.trim() : ''
  if (untrackedHidden) {
    return HIDES_UNTRACKED_CONTENT.has(configured) ? [] : ['-c', 'diff.ignoreSubmodules=untracked']
  }
  return configured === '' ? ['-c', 'diff.ignoreSubmodules=none'] : []
}

/** `git check-attr -z` answers three fields a path: the path, the attribute and its value. */
const CHECK_ATTR_FIELDS = 3
/** `git diff --name-status -z` and `--raw -z` answer two fields a file: the change, then the path. */
const NAME_STATUS_FIELDS = 2

/**
 * The files among `paths` that use the required clean filter whose failure `stderr` reports (as
 * with git-lfs missing on the Host); none when it reports none. Git stops at the first such file,
 * so the caller leaves them all out and tries once more.
 */
export async function filesOfFailedFilter(root: string, stderr: string, paths: readonly string[]) {
  const filter = FAILED_CLEAN_FILTER.exec(stderr)?.[1]
  const matched = new Set<string>()
  if (filter === undefined || paths.length === 0) return matched
  // Streamed: three fields for each of up to every untracked file would pass a buffered read.
  const fields: string[] = []
  // An empty `filter=` is an empty field, kept so the triples stay aligned.
  const entries = nulSeparatedEntries(
    (field) => {
      fields.push(field)
      if (fields.length < CHECK_ATTR_FIELDS) return
      const [entry, , value] = fields.splice(0, CHECK_ATTR_FIELDS)
      if (entry !== undefined && value === filter) matched.add(entry)
    },
    { keepEmptyFields: true },
  )
  const checked = await streamGit(
    root,
    ['check-attr', '-z', '--stdin', 'filter'],
    (chunk) => entries.push(chunk),
    { input: paths.join('\0') },
  )
  entries.end()
  return checked.code === 0 ? matched : new Set<string>()
}

/** Characters a `glob` pathspec reads as wildcards or escapes. */
const GLOB_SPECIAL = /^[*?[\\]$/u

/**
 * A pathspec that leaves out the file `entry`, from the repository's top, but no path of
 * `inDiff`; null when no form does. A literal pathspec also matches everything under a folder of
 * that name (a tracked `data.bin/` a `data.bin` file replaced), so it is a `glob` one with one
 * code point escaped, which Git matches as a whole path. Git also compares a pathspec's text with
 * each path before it matches it as a pattern, as a file and as a folder, so `data.bi\\n` leaves
 * out a file literally named `data.bi\\n` and everything under a folder of that name too (no name
 * has a backslash on Windows): the escape moves to an earlier code point while that text is a path
 * the diff could list or one of its folders (`taken`). A path outside the diff is never shown.
 * Code points, not UTF-16 units: a backslash between an emoji's surrogates broke both halves.
 */
function fileExclusion(entry: string, taken: ReadonlySet<string>) {
  const points = Array.from(entry)
  const escaped = points.map((point) => (GLOB_SPECIAL.test(point) ? `\\${point}` : point))
  for (let index = points.length - 1; index >= 0; index -= 1) {
    const point = points[index] ?? ''
    if (point === '/' || GLOB_SPECIAL.test(point)) continue
    const pattern = escaped.with(index, `\\${point}`).join('')
    if (!taken.has(pattern)) return `:(top,exclude,glob)${pattern}`
  }
  // A name of glob characters only (`*`, `?/[`): their own escapes already make it a pattern.
  const pattern = escaped.join('')
  return pattern !== entry && !taken.has(pattern) ? `:(top,exclude,glob)${pattern}` : null
}

/** The paths `inDiff` and every folder above one: the texts no exclusion may have. */
function takenTexts(inDiff: Iterable<string>) {
  const taken = new Set<string>()
  for (const entry of inDiff) {
    taken.add(entry)
    for (let slash = entry.indexOf('/'); slash !== -1; slash = entry.indexOf('/', slash + 1)) {
      taken.add(entry.slice(0, slash))
    }
  }
  return taken
}

/** Pathspecs for the whole repository but the files `paths`, or null if one cannot be made. */
function everythingBut(paths: Iterable<string>, inDiff: Iterable<string>) {
  const taken = takenTexts(inDiff)
  const exclusions: string[] = []
  for (const entry of paths) {
    const exclusion = fileExclusion(entry, taken)
    if (exclusion === null) return null
    exclusions.push(exclusion)
  }
  return ['--', ':/', ...exclusions]
}

/** Modes of a regular file: the only working copy a clean filter reads. */
const REGULAR_FILE_MODES = new Set(['100644', '100755'])

/**
 * The paths whose stat data the index does not match (`git diff-files`, which does not refresh),
 * and of them the working copies Git reads to compare them: the regular files, not deleted ones. A file staged while its
 * filter worked, or a symlink, is not among them. Listed from stat data alone, except for a racily
 * clean entry (written and staged in the same second as the index): Git reads that one to tell,
 * runs its filter and fails, and the caller keeps its failure, as on main.
 */
async function workingCopiesGitReads(root: string) {
  const listed = await runGit(root, [
    ...GIT_RAW_PATHS,
    'diff-files',
    '--raw',
    '-z',
    '--no-renames',
    '--no-relative',
  ])
  if (listed.code !== 0) return null
  const fields = listed.stdout.split('\0')
  const read = new Set<string>()
  const unstaged = new Set<string>()
  for (let index = 0; index + 1 < fields.length; index += NAME_STATUS_FIELDS) {
    // `:<old mode> <new mode> <old id> <new id> <change>`, then the path.
    const [, mode = ''] = (fields[index] ?? '').split(' ')
    const entry = fields[index + 1] ?? ''
    unstaged.add(entry)
    if (REGULAR_FILE_MODES.has(mode)) read.add(entry)
  }
  return { read, unstaged }
}

/**
 * The tracked files whose working copy Git reads through the required clean filter whose failure
 * `stderr` reports (in English), each with its change against `base`, and the pathspecs of the
 * whole repository but them, so a diff can leave them out and list them as unreadable. Null when
 * `stderr` reports another failure, Git could not list them, no pathspec leaves one out alone, or
 * more than `EXCLUSION_LIMIT` files or a command line's worth (`exclusionsFitCommandLine`) would
 * be left out: the caller keeps its failure.
 */
export async function trackedFilesOfFailedFilter(
  root: string,
  stderr: string,
  base: string,
  submodules: readonly string[],
) {
  if (!FAILED_CLEAN_FILTER.test(stderr)) return null
  const working = await workingCopiesGitReads(root)
  if (working === null) return null
  const listed = await runGit(root, [
    ...GIT_RAW_PATHS,
    // The retry's submodule configuration, so it lists the paths the retry can show.
    ...submodules,
    '-c',
    'diff.autoRefreshIndex=false',
    'diff',
    '--name-status',
    '-z',
    '--no-renames',
    '--no-relative',
    base,
    '--',
  ])
  if (listed.code !== 0) return null
  const fields = listed.stdout.split('\0')
  const changed = new Map<string, string>()
  for (let index = 0; index + 1 < fields.length; index += NAME_STATUS_FIELDS) {
    changed.set(fields[index + 1] ?? '', fields[index] ?? '')
  }
  const filtered = await filesOfFailedFilter(root, stderr, [...working.read])
  if (filtered.size === 0 || filtered.size > EXCLUSION_LIMIT) return null
  // Every path the diff against `base` or the index could list: no exclusion may match one.
  const pathspecs = everythingBut(filtered, [...changed.keys(), ...working.unstaged])
  if (pathspecs === null || !exclusionsFitCommandLine(pathspecs)) return null
  const files = new Map([...filtered].map((entry) => [entry, changed.get(entry) ?? 'M']))
  return { files, pathspecs }
}
