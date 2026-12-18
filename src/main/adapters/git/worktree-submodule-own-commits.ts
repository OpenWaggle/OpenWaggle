import { platformPath } from '../../platform/platform-services'
import { commonDirectory, isNetworkRemoteUrl } from './owning-project-path'
import { submoduleGit } from './workspace-handoff-submodule-state'
import { worktreeFailure } from './worktree-failures'
import { withFileSystem, isNotFound } from '../../platform/platform-file-errors'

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
 * `origin/HEAD`), each followed by its arguments or a colon, or alone: Git 2.48 and later log a
 * remote's HEAD that a fetch creates as just `fetch`. `update by push` is not one.
 */
const SENT_BY_THE_REMOTE = /^(?:fetch|pull|clone)(?:[ :]|$)/u
/** The new value of an entry that deleted the branch. */
const NO_COMMIT = /^0+$/u
/**
 * A `git remote -v` line for a URL a remote fetches from or pushes to, as Git does (`insteadOf`
 * and `pushInsteadOf` applied, `pushurl` shown).
 */
const REMOTE_URL = /^([^\t]+)\t(.*) \((?:fetch|push)\)$/u

/**
 * The commits a shallow repository's history is cut at, and the parent each has past the cut,
 * which `--pretty=raw` shows from the commit itself. None for a whole repository.
 */
async function shallowCommits(folder: string, common: string) {
  const shallow = platformPath().join(common, 'shallow')
  const listed = await withFileSystem((fs) => fs.readFileString(shallow, 'utf8')).catch(
    (error: unknown) => {
      if (isNotFound(error)) return ''
      throw error
    },
  )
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
  const entries = await withFileSystem((fs) => fs.readDirectoryEntries(folder)).catch(
    (error: unknown) => {
      if (isNotFound(error)) return []
      throw error
    },
  )
  const found = await Promise.all(
    entries.map(async (entry) => {
      const child = platformPath().join(folder, entry.name)
      if (entry.type === 'Directory') return reflogFiles(child)
      return entry.type === 'File' ? [child] : []
    }),
  )
  return found.flat()
}

/**
 * The remotes that count for this check: those every URL of which, to fetch from and to push to,
 * reaches another machine (`isNetworkRemoteUrl`). A remote at a local path or `file://` URL, even
 * another clone, does not, nor does one this machine serves, nor one whose `pushurl` is a folder
 * here: what it has may be the person's own, in a folder that can go. `of` names the remote a ref below `refs/remotes/` is of: the longest name it starts
 * with, `team/x` for `team/x/main`.
 */
async function readRemotes(folder: string) {
  const listed = await submoduleGit(folder, ['remote', '-v'])
  if (listed.code !== 0) throw new Error(`Reading the remotes failed: ${listed.stderr}`)
  const urls = listed.stdout.split('\n').flatMap((line) => {
    const [, name, url] = REMOTE_URL.exec(line) ?? []
    return name === undefined || url === undefined ? [] : [{ name, url }]
  })
  const names = [...new Set(urls.map(({ name }) => name))].toSorted((a, b) => b.length - a.length)
  const network = new Set(
    names.filter((name) => urls.every((url) => url.name !== name || isNetworkRemoteUrl(url.url))),
  )
  const of = (ref: string) => names.find((name) => ref.startsWith(`${name}/`))
  return { names, network, of }
}

/** The arguments a fetch or pull reflog message gives, before the `: <what it did>` it ends with */
function fetchArguments(message: string) {
  const end = message.lastIndexOf(': ')
  return (end === -1 ? message : message.slice(0, end)).split(' ').slice(1)
}

/**
 * What the remote-tracking branches of the remotes that count (`readRemotes`) say; any other
 * ref below `refs/remotes/` is left out, with its reflog. Their entries' new values, split by who
 * wrote them: a fetch or pull whose only argument that is not an option is the name of a remote
 * that counts (`fetched`, `fetch --prune origin`); anything but a fetch, pull or clone, a push
 * first of all (`pushed`). Every other fetch, pull or clone takes nothing away: one from a URL or
 * a path, from a name no remote has now, `git fetch` with no repository named (its remote is not
 * recorded), one given a refspec or an option's value, and a clone. The message splits a path
 * with a space, `origin copy`, into what looks like a remote and a refspec. A ref such an
 * entry wrote last is left out too, with each HEAD above it, which may point at it. `remotes`
 * gives `rev-list` the refs that stay, one `--glob` per remote that counts, after the `--exclude`
 * of what is left out (a remote whose name is below its, such as `team/x` below `team`, too).
 * None for a repository whose reflogs are not files (reftable) or were not kept.
 */
async function remoteTracking(folder: string, common: string) {
  const logs = platformPath().join(common, 'logs')
  const [remotes, files] = await Promise.all([
    readRemotes(folder),
    reflogFiles(platformPath().join(logs, 'refs', 'remotes')),
  ])
  const texts = await Promise.all(
    files.map((file) => withFileSystem((fs) => fs.readFileString(file, 'utf8'))),
  )
  const negates = (message: string) => {
    const [repository, ...more] = fetchArguments(message).filter((arg) => !arg.startsWith('-'))
    return (
      SENT_BY_THE_REMOTE.test(message) &&
      repository !== undefined &&
      more.length === 0 &&
      remotes.network.has(repository)
    )
  }
  const leftOut = new Set(
    remotes.names
      .filter((name) => !remotes.network.has(name))
      .map((name) => `refs/remotes/${name}/*`),
  )
  const fetched = new Set<string>()
  const pushed = new Set<string>()
  files.forEach((file, index) => {
    const ref = platformPath().relative(logs, file).split(platformPath().sep).join('/')
    const name = ref.slice('refs/remotes/'.length)
    const remote = remotes.of(name)
    if (remote === undefined || !remotes.network.has(remote)) return
    const entries = (texts[index] ?? '').split('\n').flatMap((line) => {
      const [, value, message] = REFLOG_LINE.exec(line) ?? []
      return value === undefined || message === undefined ? [] : [{ value, message }]
    })
    for (const { value, message } of entries) {
      if (NO_COMMIT.test(value)) continue
      if (negates(message)) {
        fetched.add(value)
        continue
      }
      if (!SENT_BY_THE_REMOTE.test(message)) pushed.add(value)
    }
    const last = entries.at(-1)
    if (last !== undefined && SENT_BY_THE_REMOTE.test(last.message) && !negates(last.message)) {
      const folders = name.split('/').slice(0, -1)
      leftOut.add(ref)
      for (const depth of folders.keys()) {
        leftOut.add(`refs/remotes/${folders.slice(0, depth + 1).join('/')}/HEAD`)
      }
    }
  })
  const excludes = [...leftOut].map((pattern) => `--exclude=${pattern}`)
  return {
    common,
    fetched: [...fetched],
    pushed: [...pushed],
    remotes: [...remotes.network].flatMap((name) => [...excludes, `--glob=refs/remotes/${name}/*`]),
  }
}

/**
 * Whether every commit of the repository that no remote-tracking branch reaches came from the
 * remote. What counts is what `rev-list --all --reflog` reaches, old reflog values included, as
 * without this look. Taken away from it, with the history below each:
 *
 * - The commits a shallow fetch cut the history at, and the parent each names past the cut, when
 *   a remote counts. The remote sent the cut commit, and the parent is in the history the remote
 *   has, so neither was made here. A commit made here on top of either is not below it, and
 *   still counts. With no remote that counts, what sent them may be a folder here.
 * - The new value of each remote-tracking reflog entry that a fetch or pull from a remote that
 *   counts wrote (`remoteTracking`): what the remote's branch held at that moment, so the remote
 *   had it and all below it. The old values are not taken away: a push may have written the one
 *   before, and a push entry's own value never is.
 *
 * Could a commit taken away be the person's own work that only this repository holds? Only one
 * the remote had once, and dropped since: a fetch is not sent a commit the remote does not have.
 * Only a remote on another machine counts (`readRemotes`): a fetch from a folder here, this
 * repository itself included, takes nothing away. From such a remote, a commit was the person's
 * when a push from here put it there and the remote then rewrote it. So the commits a push entry
 * names (and anything but a fetch entry) are asked again with no fetched history taken away
 * (`pushed`): a pushed commit a teammate's forced push left behind, and a fetch then went past,
 * still counts.
 * What this cannot see is a push that no remote-tracking branch recorded (to a URL, or to a ref no
 * fetch refspec maps) or whose entry has expired, when a fetch later brought a commit built on it
 * and the remote then dropped both.
 *
 * `--ignore-missing` comes before `--stdin` (read where it stands): a parent past a shallow cut
 * is often not here. A ref whose commit is missing still fails, in the quick look before this.
 * Anything that cannot be read answers no. One process, two when a shallow repository's parents
 * are read, and one more when a push entry has to be asked.
 */
async function onlyFromTheRemote(
  folder: string,
  tracking: Awaited<ReturnType<typeof remoteTracking>>,
) {
  const { common, fetched, pushed, remotes } = tracking
  // With no remote that counts, the remote that sent the shallow history may be a folder here.
  const shallow = remotes.length === 0 ? [] : await shallowCommits(folder, common)
  const negated = [...shallow, ...fetched].map((commit) => `^${commit}`)
  // Stdin is read with no `--not` in force: each `^` line is one more commit taken away.
  const own = await submoduleGit(
    folder,
    [
      ...['rev-list', '--ignore-missing', '--max-count=1', '--all', '--reflog'],
      ...['--not', ...remotes, '--stdin'],
    ],
    { input: `${negated.join('\n')}\n` },
  )
  if (own.code !== 0 || own.stdout.trim() !== '') return false
  if (pushed.length === 0) return true
  // Stdin is read where `--stdin` stands, before `--not`: the pushed commits are the positives.
  const stillPushed = await submoduleGit(
    folder,
    ['rev-list', '--ignore-missing', '--max-count=1', '--stdin', '--not', ...remotes],
    { input: `${pushed.join('\n')}\n` },
  )
  return stillPushed.code === 0 && stillPushed.stdout.trim() === ''
}

/**
 * What of its own the submodule's repository holds that no remote-tracking ref has, or null: a
 * stash, or a commit that a branch, a tag or only a reflog reaches. In the usual case two processes
 * side by side, a look past every remote-tracking ref and `git remote -v`, with the remote-tracking
 * reflogs read, then the look past only the refs of the remotes that count. When it finds
 * something, `onlyFromTheRemote` looks again, and one more tells a stash apart.
 * A commit only a tag reaches is the person's: whether a tag came from a fetch is not recorded.
 */
async function ownCommits(folder: string, gitDir: string) {
  const git = (args: string[]) => submoduleGit(folder, args)
  const look = (remotes: readonly string[]) =>
    git(['rev-list', '--all', '--reflog', '--max-count=1', '--not', ...remotes])
  const [first, tracking] = await Promise.all([
    look(['--remotes']),
    commonDirectory(gitDir)
      .then((common) => remoteTracking(folder, common))
      .catch(() => null),
  ])
  // Remotes that cannot be read are not vouched for, even with nothing found: they may be here.
  if (tracking === null && first.stdout.trim() === '') {
    throw new Error("The remotes or the remote-tracking branches' reflogs could not be read.")
  }
  // What the look past every remote-tracking ref finds, the look past fewer finds too.
  const found = first.code === 0 && first.stdout.trim() !== ''
  const own = tracking === null || found ? first : await look(tracking.remotes)
  const fromTheRemote =
    tracking !== null &&
    own.code === 0 &&
    (own.stdout.trim() === '' || (await onlyFromTheRemote(folder, tracking).catch(() => false)))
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
  const entries = await withFileSystem((fs) =>
    fs.readDirectory(platformPath().join(gitDir, 'worktrees')),
  ).catch((error: unknown) => {
    if (isNotFound(error)) return []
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
