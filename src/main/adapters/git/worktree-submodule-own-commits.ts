import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { isEnoent } from '@shared/utils/node-error'
import { submoduleGit } from './workspace-handoff-submodule-state'
import { worktreeFailure } from './worktree-failures'

/*
 * What a submodule's repository holds of the person's own that removing the worktree would delete
 * with it: commits no remote has, a stash, worktrees of its own (ADR 0060).
 */

/** A parent line of a commit as `--pretty=raw` shows it; its message lines are indented. */
const PARENT_LINE = /^parent ([0-9a-f]+)$/u
/** A reflog line: the old and the new value, who and when, then a tab and the message. */
const REFLOG_LINE = /^[0-9a-f]+ ([0-9a-f]+) [^\t]*\t(.*)$/u
/**
 * The messages Git writes on a remote-tracking branch when the remote sent its value: `fetch`
 * (also from `git remote update` and `git submodule update`), `pull`, and `clone` (on
 * `origin/HEAD`), each followed by its arguments or a colon. `update by push` is not one.
 */
const SENT_BY_THE_REMOTE = /^(?:fetch|pull|clone)[ :]/u
/** The new value of an entry that deleted the branch. */
const NO_COMMIT = /^0+$/u

/** The folder a repository keeps its refs, logs and `shallow` file in: its own, or the common one. */
async function commonDirectory(gitDir: string) {
  const named = await readFile(path.join(gitDir, 'commondir'), 'utf8').catch((error: unknown) => {
    if (isEnoent(error)) return null
    throw error
  })
  return named === null ? gitDir : path.resolve(gitDir, named.trim())
}

/**
 * The commits a shallow repository's history is cut at, and the parent each has past the cut,
 * which `--pretty=raw` shows from the commit itself. None for a whole repository.
 */
async function shallowCommits(folder: string, common: string) {
  const listed = await readFile(path.join(common, 'shallow'), 'utf8').catch((error: unknown) => {
    if (isEnoent(error)) return ''
    throw error
  })
  const cut = listed.split('\n').filter((line) => line !== '')
  if (cut.length === 0) return cut
  const shown = await submoduleGit(folder, ['log', '--pretty=raw', '--no-walk', '--stdin'], {
    input: `${cut.join('\n')}\n`,
  })
  if (shown.code !== 0) throw new Error(`Reading the shallow commits failed: ${shown.stderr}`)
  const parents = shown.stdout.split('\n').flatMap((line) => PARENT_LINE.exec(line)?.[1] ?? [])
  return [...cut, ...parents]
}

/** Every reflog file under `folder`, at every depth; none when it is not there. */
async function reflogFiles(folder: string): Promise<string[]> {
  const entries = await readdir(folder, { withFileTypes: true }).catch((error: unknown) => {
    if (isEnoent(error)) return []
    throw error
  })
  const found = await Promise.all(
    entries.map(async (entry) => {
      const child = path.join(folder, entry.name)
      if (entry.isDirectory()) return reflogFiles(child)
      return entry.isFile() ? [child] : []
    }),
  )
  return found.flat()
}

/**
 * The new values of the remote-tracking branches' reflog entries, split by who wrote them: a
 * fetch, pull or clone (`fetched`), or anything else, a push first of all (`pushed`). None for a
 * repository whose reflogs are not files (reftable) or were not kept.
 */
async function remoteTrackingValues(common: string) {
  const files = await reflogFiles(path.join(common, 'logs', 'refs', 'remotes'))
  const fetched = new Set<string>()
  const pushed = new Set<string>()
  for (const text of await Promise.all(files.map((file) => readFile(file, 'utf8')))) {
    for (const line of text.split('\n')) {
      const [, value, message] = REFLOG_LINE.exec(line) ?? []
      if (value === undefined || message === undefined || NO_COMMIT.test(value)) continue
      ;(SENT_BY_THE_REMOTE.test(message) ? fetched : pushed).add(value)
    }
  }
  return { fetched: [...fetched], pushed: [...pushed] }
}

/**
 * Whether every commit of the repository that no remote-tracking branch reaches came from the
 * remote. What counts is what `rev-list --all --reflog` reaches, old reflog values included, as
 * without this look. Taken away from it, with the history below each:
 *
 * - The commits a shallow fetch cut the history at, and the parent each names past the cut. The
 *   remote sent the cut commit, and the parent is in the history the remote has, so neither was
 *   made here. A commit made here on top of either is not below it, and still counts.
 * - The new value of each remote-tracking reflog entry a fetch, pull or clone wrote: what the
 *   remote's branch held at that moment, so the remote had it and all below it. The old values are
 *   not taken away: a push may have written the one before, and a push entry's own value never is.
 *
 * Could a commit taken away be the person's own work that only this repository holds? Only one
 * the remote had once, and dropped since: a fetch is not sent a commit the remote does not have.
 * The one way such a commit was the person's is a push from here that the remote then rewrote. So
 * the commits a push entry names (and anything but a fetch entry) are asked again with no fetched
 * history taken away (`pushed`): a pushed commit a teammate's forced push left behind, and a fetch
 * then went past, still counts. What this cannot see is a push that no remote-tracking branch
 * recorded (to a URL, or to a ref no fetch refspec maps) or whose entry has expired, when a fetch
 * later brought a commit built on it and the remote then dropped both.
 *
 * `--ignore-missing` comes before `--stdin` (read where it stands): a parent past a shallow cut
 * is often not here. A ref whose commit is missing still fails, in the quick look before this.
 * Anything that cannot be read answers no. One process, two when a shallow repository's parents
 * are read, and one more when a push entry has to be asked.
 */
async function onlyFromTheRemote(folder: string, gitDir: string) {
  const common = await commonDirectory(gitDir)
  const [shallow, { fetched, pushed }] = await Promise.all([
    shallowCommits(folder, common),
    remoteTrackingValues(common),
  ])
  const negated = [...shallow, ...fetched].map((commit) => `^${commit}`)
  // Stdin is read with no `--not` in force: each `^` line is one more commit taken away.
  const own = await submoduleGit(
    folder,
    [
      ...['rev-list', '--ignore-missing', '--max-count=1', '--all', '--reflog'],
      ...['--not', '--remotes', '--stdin'],
    ],
    { input: `${negated.join('\n')}\n` },
  )
  if (own.code !== 0 || own.stdout.trim() !== '') return false
  if (pushed.length === 0) return true
  // Stdin is read where `--stdin` stands, before `--not`: the pushed commits are the positives.
  const stillPushed = await submoduleGit(
    folder,
    ['rev-list', '--ignore-missing', '--max-count=1', '--stdin', '--not', '--remotes'],
    { input: `${pushed.join('\n')}\n` },
  )
  return stillPushed.code === 0 && stillPushed.stdout.trim() === ''
}

/**
 * What of its own the submodule's repository holds that no remote-tracking ref has, or null: a
 * stash, or a commit that a branch, a tag or only a reflog reaches. One process in the usual case;
 * when that finds something, `onlyFromTheRemote` looks again, and one more tells a stash apart.
 * A commit only a tag reaches is the person's: whether a tag came from a fetch is not recorded.
 */
async function ownCommits(folder: string, gitDir: string) {
  const git = (args: string[]) => submoduleGit(folder, args)
  const own = await git(['rev-list', '--all', '--reflog', '--max-count=1', '--not', '--remotes'])
  if (own.code === 0 && own.stdout.trim() === '') return null
  const fromTheRemote =
    own.code === 0 && (await onlyFromTheRemote(folder, gitDir).catch(() => false))
  if (fromTheRemote) return null
  // A repository that cannot be read is kept, as one that holds something is.
  const stash = await git(['rev-parse', '--verify', '--quiet', 'refs/stash'])
  return stash.code === 0 ? 'stash' : 'commits'
}

function ownCommitsSentence(name: string, kind: 'stash' | 'commits') {
  return kind === 'stash'
    ? `Submodule ${name} has stashed changes. Apply or drop them, or force-remove to discard them.`
    : `Submodule ${name} has commits that are not on its remote's branches, some possibly only in its reflog. Push the ones you want to keep, or force-remove to discard them.`
}

/**
 * Whether a repository has worktrees of its own (`git worktree add` in the submodule): Git keeps
 * each one's index, HEAD and submodule repositories under the repository's `worktrees` folder,
 * which is deleted with it, and nothing else reads them. A stale entry counts too. A folder that
 * cannot be read throws.
 */
async function hasWorktreesOfItsOwn(gitDir: string) {
  const entries = await readdir(path.join(gitDir, 'worktrees')).catch((error: unknown) => {
    if (isEnoent(error)) return []
    throw error
  })
  return entries.length > 0
}

/**
 * Why a checked-out submodule whose repository goes with the worktree keeps it, or null: commits
 * or a stash only its repository holds, or worktrees of its own. Throws when they cannot be read.
 */
export async function ownRepositoryRefusal(name: string, folder: string, gitDir: string) {
  const own = await ownCommits(folder, gitDir)
  if (own) return worktreeFailure('dirty-worktree', ownCommitsSentence(name, own))
  if (await hasWorktreesOfItsOwn(gitDir)) {
    return worktreeFailure(
      'dirty-worktree',
      `Submodule ${name} has worktrees of its own. Remove them, or force-remove to discard them.`,
    )
  }
  return null
}
