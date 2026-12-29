import { runWithGitNetworkLock } from '../../services/git/mutation-lock'
import { parseConfiguredRemoteNames } from '../../services/git/remote-branch-name'
import { isGitRepository, networkGitOptions, runGit } from './run-git'

/**
 * A remote sync reaches the network from an interactive path, so it must be bounded and must never
 * prompt: without this it blocks for git's own connect timeout, or forever on a credential prompt.
 */
const REMOTE_SYNC_TIMEOUT_MS = 120_000
const INVALID_REMOTE_BRANCH_SYNTAX = /[~^:?*[\\]|\.\.|@\{/
const ASCII_SPACE_CODE = 0x20
const ASCII_DEL_CODE = 0x7f

export interface RemoteSyncResult {
  readonly ok: boolean
  readonly message: string
}

export interface WorktreeBaseRemote {
  readonly remoteName: string
  readonly branchName: string
}

/**
 * The checked-out branch and the upstream it tracks, read locally without touching the network.
 * Null for a detached HEAD or a branch with no upstream, where a pull could only fail.
 */
export async function resolveTrackedBranch(projectPath: string) {
  const [branch, upstream] = await Promise.all([
    runGit(projectPath, ['symbolic-ref', '--quiet', '--short', 'HEAD']),
    runGit(projectPath, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}']),
  ])
  const branchName = branch.code === 0 ? branch.stdout.trim() : ''
  const upstreamName = upstream.code === 0 ? upstream.stdout.trim() : ''
  return branchName && upstreamName ? { branch: branchName, upstream: upstreamName } : null
}

/** Pull the current branch, refusing anything but a fast-forward so local state is never rewritten. */
export async function pullCurrentBranchFastForward(
  projectPath: string,
  options: { readonly signal?: AbortSignal } = {},
) {
  if (!(await isGitRepository(projectPath))) {
    return {
      ok: false,
      message: 'Selected folder is not a Git repository.',
    } satisfies RemoteSyncResult
  }
  const result = await runWithGitNetworkLock(projectPath, () =>
    runGit(projectPath, ['pull', '--ff-only'], {
      ...networkGitOptions(REMOTE_SYNC_TIMEOUT_MS),
      ...(options.signal ? { signal: options.signal } : {}),
    }),
  )
  return (
    result.code === 0
      ? { ok: true, message: 'Pulled latest changes.' }
      : { ok: false, message: result.stderr.trim() || 'Failed to pull.' }
  ) satisfies RemoteSyncResult
}

function hasControlOrSpaceChar(value: string) {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code <= ASCII_SPACE_CODE || code === ASCII_DEL_CODE) return true
  }
  return false
}

function isValidRemoteBranchName(branchName: string) {
  return (
    branchName.length > 0 &&
    branchName !== 'HEAD' &&
    !branchName.startsWith('-') &&
    !hasControlOrSpaceChar(branchName) &&
    !INVALID_REMOTE_BRANCH_SYNTAX.test(branchName)
  )
}

function parseRemoteQualifiedRef(refName: string, remoteNames: readonly string[]) {
  for (const remoteName of remoteNames) {
    const prefix = `${remoteName}/`
    if (refName.startsWith(prefix) && refName.length > prefix.length) {
      return { remoteName, branchName: refName.slice(prefix.length) } satisfies WorktreeBaseRemote
    }
  }
  return null
}

/**
 * Resolves the remote and remote branch to fetch for a worktree base ref:
 * 1. For a local branch, uses its configured upstream remote and merge branch (even if the remote
 *    is not `origin` or the remote branch name differs).
 * 2. For an already remote-qualified ref (`upstream/main`), uses that remote and branch.
 * 3. For a local branch without a configured remote upstream, falls back to `origin` (or the first
 *    configured remote in config order when `origin` is absent) with the same branch name.
 * Returns null when no matching remote exists or `refName` is not a fetchable branch name.
 */
export async function resolveWorktreeBaseRemote(projectPath: string, refName: string) {
  const [remotesResult, localRefResult] = await Promise.all([
    runGit(projectPath, ['remote']),
    runGit(projectPath, [
      'for-each-ref',
      '--format=%(refname)%09%(upstream:remotename)%09%(upstream:remoteref)',
      `refs/heads/${refName}`,
    ]),
  ])
  if (remotesResult.code !== 0) return null
  const configuredRemotes = parseConfiguredRemoteNames(remotesResult.stdout)
  if (configuredRemotes.length === 0) return null
  const remotesLongestFirst = [...configuredRemotes].sort(
    (left, right) => right.length - left.length,
  )

  const exactLocal =
    localRefResult.code === 0
      ? localRefResult.stdout
          .split('\n')
          .map((line) => line.replace(/\r$/u, '').split('\t'))
          .find(([fullName]) => fullName === `refs/heads/${refName}`)
      : undefined

  let target: WorktreeBaseRemote | null = null
  if (exactLocal) {
    const [, upstreamRemote = '', upstreamMerge = ''] = exactLocal
    // A remote of "." tracks another local branch, not a network remote.
    if (configuredRemotes.includes(upstreamRemote) && upstreamMerge.startsWith('refs/heads/')) {
      target = {
        remoteName: upstreamRemote,
        branchName: upstreamMerge.slice('refs/heads/'.length),
      }
    } else {
      const fallbackRemote = configuredRemotes.includes('origin') ? 'origin' : configuredRemotes[0]
      if (fallbackRemote) {
        target = { remoteName: fallbackRemote, branchName: refName }
      }
    }
  } else {
    target = parseRemoteQualifiedRef(refName, remotesLongestFirst)
  }

  return target !== null &&
    configuredRemotes.includes(target.remoteName) &&
    isValidRemoteBranchName(target.branchName)
    ? target
    : null
}

/**
 * Fetches `target` into its remote-tracking ref and returns `<remote>/<branch>` when the remote
 * branch exists and resolves to a commit, or null on network/missing-ref failure.
 */
export async function fetchWorktreeBaseRef(
  projectPath: string,
  target: WorktreeBaseRemote,
  options: { readonly signal?: AbortSignal } = {},
) {
  const remoteRefName = `${target.remoteName}/${target.branchName}`
  const refspec = `+refs/heads/${target.branchName}:refs/remotes/${remoteRefName}`
  const fetchResult = await runWithGitNetworkLock(projectPath, () =>
    runGit(projectPath, ['fetch', '--quiet', '--no-tags', '--', target.remoteName, refspec], {
      ...networkGitOptions(REMOTE_SYNC_TIMEOUT_MS),
      ...(options.signal ? { signal: options.signal } : {}),
    }),
  )
  if (fetchResult.code !== 0) return null
  const verified = await runGit(projectPath, [
    'rev-parse',
    '--verify',
    '--quiet',
    `refs/remotes/${remoteRefName}^{commit}`,
  ])
  return verified.code === 0 ? remoteRefName : null
}

/**
 * Whether the local branch is an ancestor of (or equal to) its remote-tracking tip, so basing work
 * on `<remote>/<branch>` keeps every local commit while gaining the remote's latest work.
 */
export async function localBranchIsBehindRemote(
  projectPath: string,
  branch: string,
  remoteRef = `origin/${branch}`,
) {
  const result = await runGit(projectPath, ['merge-base', '--is-ancestor', branch, remoteRef])
  return result.code === 0
}

/**
 * Whether `<branch>` names a local branch, including slash-named ones (`feature/foo`). Used to
 * distinguish a chosen local branch from an already remote-qualified or namespaced ref.
 */
export async function isLocalBranch(projectPath: string, branch: string) {
  const result = await runGit(projectPath, [
    'rev-parse',
    '--verify',
    '--quiet',
    `refs/heads/${branch}`,
  ])
  return result.code === 0
}
