import { readdir, readFile, realpath } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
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
 * `origin/HEAD`), each followed by its arguments or a colon, or alone: Git 2.48 and later log a
 * remote's HEAD that a fetch creates as just `fetch`. `update by push` is not one.
 */
const SENT_BY_THE_REMOTE = /^(?:fetch|pull|clone)(?:[ :]|$)/u
/** The new value of an entry that deleted the branch. */
const NO_COMMIT = /^0+$/u
/** A relative path or `file:` URL fetch argument, rather than a remote's name or a refspec. */
const RELATIVE_OR_FILE_URL = /^(?:\.\.?(?:[\\/]|$)|file:)/iu
/** What `git config -z --get-regexp` prints for a remote's URL: `remote.<name>.url`, newline, URL. */
const REMOTE_URL = /^remote\.(.+)\.url\n([^]*)$/u
/** The Git directory a `.git` file points at. */
const GITDIR_LINE = /^gitdir: (.+)$/mu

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
 * Whether a path or `file:` URL, relative to the work folder as Git reads it, names this
 * repository: its work folder, Git directory or common one, or a `.git` file pointing at one.
 */
async function namesHere(location: string, folder: string, here: ReadonlySet<string>) {
  try {
    const real = await realpath(
      /^file:/iu.test(location) ? fileURLToPath(location) : path.resolve(folder, location),
    )
    if (here.has(real)) return true
    const pointer = await readFile(real, 'utf8').catch(() => '')
    const named = GITDIR_LINE.exec(pointer)?.[1]
    return named !== undefined && here.has(await realpath(path.resolve(path.dirname(real), named)))
  } catch {
    return false
  }
}

/** The remotes whose URL is this repository itself (`git remote add self .`): not a remote. */
async function remotesHere(folder: string, here: ReadonlySet<string>) {
  const listed = await submoduleGit(folder, ['config', '-z', '--get-regexp', '^remote\\..*\\.url$'])
  // Exit code 1: no remote has a URL.
  if (listed.code === 1) return new Set<string>()
  if (listed.code !== 0) throw new Error(`Reading the remotes failed: ${listed.stderr}`)
  const urls = listed.stdout.split('\0').flatMap((entry) => {
    const [, name, url] = REMOTE_URL.exec(entry) ?? []
    return name === undefined || url === undefined ? [] : [{ name, url }]
  })
  const named = await Promise.all(urls.map(({ url }) => namesHere(url, folder, here)))
  return new Set(urls.filter((_, index) => named[index]).map(({ name }) => name))
}

/** The arguments a fetch or pull reflog message gives, before the `: <what it did>` it ends with. */
function fetchArguments(message: string) {
  const end = message.lastIndexOf(': ')
  return (end === -1 ? message : message.slice(0, end)).split(' ').slice(1)
}

/**
 * What the remote-tracking reflogs say. The new values of their entries split by who wrote them:
 * a fetch, pull or clone (`fetched`), or anything else, a push first of all (`pushed`). None for
 * a repository whose reflogs are not files (reftable) or were not kept. A fetch from this very
 * repository (`git fetch . main:refs/remotes/origin/main`, or from a remote whose URL is here) is
 * neither: its commits are the person's. `excluded` holds what `--remotes` must leave out, as
 * `--exclude` reads it (below `refs/remotes/`): the refs of a remote that is here, and a ref such
 * a fetch wrote last. A remote whose URL `url.<base>.insteadOf` rewrites to here is not seen.
 */
async function remoteTracking(folder: string, gitDir: string, common: string) {
  const logs = path.join(common, 'logs')
  const here = new Set(
    await Promise.all([folder, gitDir, common].map((one) => realpath(one).catch(() => one))),
  )
  const [selfRemotes, files] = await Promise.all([
    remotesHere(folder, here),
    reflogFiles(path.join(logs, 'refs', 'remotes')),
  ])
  const texts = await Promise.all(files.map((file) => readFile(file, 'utf8')))
  const entries = texts.map((text) =>
    text.split('\n').flatMap((line) => {
      const [, value, message] = REFLOG_LINE.exec(line) ?? []
      return value === undefined || message === undefined ? [] : [{ value, message }]
    }),
  )
  const pathLike = (arg: string) => RELATIVE_OR_FILE_URL.test(arg) || path.isAbsolute(arg)
  const paths = new Set(
    entries
      .flat()
      .flatMap(({ message }) =>
        SENT_BY_THE_REMOTE.test(message) ? fetchArguments(message).filter(pathLike) : [],
      ),
  )
  const pathsHere = new Set(
    (
      await Promise.all(
        [...paths].map(async (arg) => ((await namesHere(arg, folder, here)) ? [arg] : [])),
      )
    ).flat(),
  )
  const fromHere = (message: string) =>
    SENT_BY_THE_REMOTE.test(message) &&
    fetchArguments(message).some((arg) => arg === '.' || selfRemotes.has(arg) || pathsHere.has(arg))
  const excluded = new Set([...selfRemotes].map((name) => `${name}/*`))
  const fetched = new Set<string>()
  const pushed = new Set<string>()
  files.forEach((file, index) => {
    const ref = path.relative(logs, file).split(path.sep).join('/')
    const name = ref.slice('refs/remotes/'.length)
    if ([...selfRemotes].some((remote) => name.startsWith(`${remote}/`))) return
    const ofRef = entries[index] ?? []
    for (const { value, message } of ofRef) {
      if (fromHere(message) || NO_COMMIT.test(value)) continue
      ;(SENT_BY_THE_REMOTE.test(message) ? fetched : pushed).add(value)
    }
    const last = ofRef.at(-1)
    // With its remote's HEAD, which names the branch it points at: elsewhere a duplicate of it.
    if (last !== undefined && fromHere(last.message)) {
      excluded.add(name).add(`${name.split('/')[0]}/HEAD`)
    }
  })
  return {
    common,
    fetched: [...fetched],
    pushed: [...pushed],
    excluded: excluded.size > 0,
    remotes: [...[...excluded].map((pattern) => `--exclude=${pattern}`), '--remotes'],
  }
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
 * A fetch from this repository itself is not a remote's, and is left out (`remoteTracking`). For a
 * real remote, such a commit was the person's when a push from here put it there and the remote
 * then rewrote it, or when the person made it in the remote (a local folder) and dropped it there;
 * the second is not told apart from a teammate's work. So the commits a push entry names (and anything but a fetch entry) are asked again with no fetched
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
async function onlyFromTheRemote(
  folder: string,
  tracking: Awaited<ReturnType<typeof remoteTracking>>,
) {
  const { common, fetched, pushed, remotes } = tracking
  const shallow = await shallowCommits(folder, common)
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
 * side by side, the look and the remotes' URLs, with the remote-tracking reflogs read; the look is
 * asked again leaving out a remote that is here. When it finds something, `onlyFromTheRemote`
 * looks again, and one more tells a stash apart.
 * A commit only a tag reaches is the person's: whether a tag came from a fetch is not recorded.
 */
async function ownCommits(folder: string, gitDir: string) {
  const git = (args: string[]) => submoduleGit(folder, args)
  const look = (remotes: readonly string[]) =>
    git(['rev-list', '--all', '--reflog', '--max-count=1', '--not', ...remotes])
  const [first, tracking] = await Promise.all([
    look(['--remotes']),
    commonDirectory(gitDir)
      .then((common) => remoteTracking(folder, gitDir, common))
      .catch(() => null),
  ])
  const own = tracking?.excluded === true ? await look(tracking.remotes) : first
  // Remotes that cannot be read are not vouched for, even with nothing found.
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
