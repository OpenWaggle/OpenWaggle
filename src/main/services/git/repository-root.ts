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
/** `git diff --name-status -z` answers two fields a file: its change letter and its path. */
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

/** Pathspecs for the whole repository but `paths`, taken literally from its top. */
export function everythingBut(paths: Iterable<string>) {
  return ['--', ':/', ...[...paths].map((entry) => `:(top,exclude,literal)${entry}`)]
}

/**
 * The tracked files changed against `base` that use the required clean filter whose failure
 * `stderr` reports (in English), each with its change letter, so a diff can leave them out and
 * list them as unreadable. Listed without reading a file (no refresh, `--name-status`); a deleted
 * file needs no filter, so it stays in the diff. Null when `stderr` reports another failure, Git
 * could not list them, or more than `EXCLUSION_LIMIT` would be left out: the caller keeps its
 * failure.
 */
export async function trackedFilesOfFailedFilter(root: string, stderr: string, base: string) {
  if (!FAILED_CLEAN_FILTER.test(stderr)) return null
  const listed = await runGit(root, [
    ...GIT_RAW_PATHS,
    '-c',
    'diff.autoRefreshIndex=false',
    'diff',
    '--name-status',
    '-z',
    '--no-renames',
    '--no-relative',
    '--diff-filter=d',
    base,
  ])
  if (listed.code !== 0) return null
  const fields = listed.stdout.split('\0')
  const changed = new Map<string, string>()
  for (let index = 0; index + 1 < fields.length; index += NAME_STATUS_FIELDS) {
    changed.set(fields[index + 1] ?? '', fields[index] ?? '')
  }
  const filtered = await filesOfFailedFilter(root, stderr, [...changed.keys()])
  if (filtered.size === 0 || filtered.size > EXCLUSION_LIMIT) return null
  return new Map([...filtered].map((entry) => [entry, changed.get(entry) ?? 'M']))
}
