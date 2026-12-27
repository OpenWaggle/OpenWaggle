import { pullCurrentBranchFastForward } from '../../adapters/git/remote-sync'
import { networkGitOptions } from '../../adapters/git/run-git'
import {
  commandScopeConfigEnvironment,
  type GitCommandConfigEntry,
  type GitHostCredential,
  type GitSignIn,
  gitHostCredentialConfig,
} from './git-host-credential'
import { runWithGitNetworkLock } from './mutation-lock'
import { signInToPush } from './push-routing-check'
import { resolvePrimaryRemoteResult } from './primary-remote'
import { isGitRepository, runGit } from './shared'
import {
  type GitPushRefReadResult,
  type GitUpstreamRef,
  readPushRef,
  readUpstreamRef,
} from './upstream-ref'

/**
 * Long enough to transfer objects over a slow link, short enough that the UI is never stuck for good.
 *
 * A push, pull or fetch reaches the network from an interactive path, so it must be bounded and must never
 * prompt: without this it blocks for git's own connect timeout, or forever on a credential prompt.
 */
const PUSH_TIMEOUT_MS = 120_000

export interface GitPushResult {
  readonly ok: boolean
  readonly code: 'ok' | 'not-git-repo' | 'no-upstream' | 'push-failed'
  readonly message: string
  readonly destination?: GitPushDestination
}

export interface GitPushDestination {
  readonly remote: string
  readonly branch: string
  /** The one configured push URL, or null when it cannot be resolved unambiguously. */
  readonly remoteUrl: string | null
  readonly multiplePushUrls: boolean
}

/** Destination approved by the default-branch gate and revalidated before a stacked action starts. */
export interface GitPinnedPushTarget {
  readonly sourceBranch: string
  readonly remote: string
  readonly branch: string
  readonly pushUrls: readonly string[]
  /** The push also moves the branch's upstream to the destination ({@link GitPushRefReadResult}). */
  readonly replacesUpstream: boolean
}

export interface GitPullResult {
  readonly ok: boolean
  readonly code: 'ok' | 'not-git-repo' | 'pull-failed'
  readonly message: string
}

type PushDestinationRead =
  | { readonly ok: true; readonly destination: GitPushDestination; readonly pushUrls: string[] }
  | { readonly ok: false; readonly message: string }

function failedPush(code: GitPushResult['code'], message: string) {
  const result: GitPushResult = { ok: false, code, message }
  return result
}

async function currentBranch(projectPath: string) {
  const result = await runGit(projectPath, ['symbolic-ref', '--quiet', '--short', 'HEAD'])
  if (result.code !== 0) {
    return result.executionFailed === true || result.stderr.trim()
      ? { ok: false }
      : { ok: true, branch: null }
  }
  return { ok: true, branch: result.stdout.trim() || null }
}

async function resolvePushDestination(projectPath: string, remote: string, branch: string) {
  const result = await runGit(projectPath, ['remote', 'get-url', '--push', '--all', remote])
  if (result.code !== 0) {
    const detail = result.stderr.trim()
    return {
      ok: false,
      message: detail
        ? `Could not read the Git push destination: ${detail}`
        : 'Could not read the Git push destination.',
    } satisfies PushDestinationRead
  }
  const remoteUrls = [
    ...new Set(
      result.stdout
        .split('\n')
        .map((value) => value.trim())
        .filter(Boolean),
    ),
  ]
  return {
    ok: true,
    pushUrls: remoteUrls,
    destination: {
      remote,
      branch,
      remoteUrl: remoteUrls.length === 1 ? (remoteUrls[0] ?? null) : null,
      multiplePushUrls: remoteUrls.length > 1,
    },
  } satisfies PushDestinationRead
}

function successfulPush(destination: GitPushDestination, message: string) {
  return {
    ok: true,
    code: 'ok',
    message,
    destination,
  } satisfies GitPushResult
}

async function readPushRefWithFallback(
  projectPath: string,
  branch: string,
  firstPushRemote: string | undefined,
) {
  const configuredPushRef = await readPushRef(projectPath, branch)
  if (!configuredPushRef.ok || configuredPushRef.upstream) return configuredPushRef

  const primaryRemoteResult = firstPushRemote ? null : await resolvePrimaryRemoteResult(projectPath)
  if (primaryRemoteResult && !primaryRemoteResult.ok) return primaryRemoteResult

  const fallbackRemote = firstPushRemote ?? primaryRemoteResult?.remote?.name ?? 'origin'
  return readPushRef(projectPath, branch, fallbackRemote)
}

function pushUrlsMatch(actual: readonly string[], expected: readonly string[]) {
  return actual.length === expected.length && actual.every((url, index) => url === expected[index])
}

/**
 * How Git signs in to push to one URL. The stacked action passes the Provider credential
 * resolver's (`gitPushSignIn`); without one, Git's own sign-in pushes.
 */
export type GitPushSignIn = (projectPath: string, pushUrl: string) => Promise<GitSignIn>

const gitOwnSignIn: GitPushSignIn = async () => ({ credential: null, advice: null })

function commandScopeGitEnvironment(entries: readonly GitCommandConfigEntry[]) {
  return {
    // Do not let an inherited command-scope config append a competing rewrite after these pins.
    GIT_CONFIG_PARAMETERS: '',
    ...commandScopeConfigEnvironment(entries),
  }
}

/** A push's command-scope config: the pinned URL's aliases and the host's credential helper. */
function pushEnvironment(
  pinnedEntries: readonly GitCommandConfigEntry[],
  credential: GitHostCredential | null,
) {
  const signIn = gitHostCredentialConfig(credential)
  const entries = [...pinnedEntries, ...signIn.entries]
  if (entries.length === 0) return {}
  const config =
    pinnedEntries.length === 0
      ? commandScopeConfigEnvironment(entries)
      : commandScopeGitEnvironment(entries)
  return { ...config, ...signIn.environment }
}

function pinnedPushUrlConfig(target: GitPinnedPushTarget | undefined) {
  if (!target) return { ok: true as const, args: [], entries: [] }
  // `git -c` separates a key from its value at the first equals sign. A configured remote may
  // legally contain `=`, but interpolating that name would pin a different config key and reopen
  // the destination-change race this command-scope override closes.
  if (target.remote.includes('=')) {
    return {
      ok: false as const,
      message: 'The approved Git remote name cannot be pinned safely.',
    }
  }
  const key = `remote.${target.remote}.pushurl`
  const aliases = target.pushUrls.map((url) => ({
    alias: `openwaggle-push-${globalThis.crypto.randomUUID()}:`,
    url,
  }))
  // Git applies url.*.insteadOf even to an explicit remote pushurl. Give each approved URL an
  // unpredictable invocation-only alias and map that alias to the URL at command scope. Rewrites
  // are applied once, so repository/global rules matching the approved URL cannot redirect the
  // result. The empty pushurl remains the documented reset for lower-priority multi-valued URLs.
  const entries: GitCommandConfigEntry[] = aliases.map(({ alias, url }) => ({
    key: `url.${url}.insteadOf`,
    value: alias,
  }))
  return {
    ok: true as const,
    args: ['-c', `${key}=`, ...aliases.flatMap(({ alias }) => ['-c', `${key}=${alias}`])],
    entries,
  }
}

function withAdvice(message: string, signIn: GitSignIn | null) {
  return signIn?.advice ? `${message} ${signIn.advice}` : message
}

function pushedMessage(pushRef: GitUpstreamRef, shouldSetUpstream: boolean) {
  const where = `${pushRef.remote}/${pushRef.branch}`
  return shouldSetUpstream ? `Pushed and set upstream to ${where}.` : `Pushed to ${where}.`
}

async function pushResolvedRef(
  projectPath: string,
  pushRef: GitUpstreamRef,
  shouldSetUpstream: boolean,
  pinnedTarget: GitPinnedPushTarget | undefined,
  signIn: GitPushSignIn,
) {
  const destinationResult = await resolvePushDestination(
    projectPath,
    pushRef.remote,
    pushRef.branch,
  )
  if (!destinationResult.ok) {
    return failedPush('push-failed', destinationResult.message)
  }
  if (pinnedTarget && !pushUrlsMatch(destinationResult.pushUrls, pinnedTarget.pushUrls)) {
    return failedPush(
      'push-failed',
      'The Git push URL changed after the destination was confirmed.',
    )
  }
  if (pinnedTarget?.pushUrls.length === 0) {
    return failedPush(
      'push-failed',
      'Could not resolve a Git push URL for the approved destination.',
    )
  }

  const pinnedConfig = pinnedPushUrlConfig(pinnedTarget)
  if (!pinnedConfig.ok) {
    return failedPush('push-failed', pinnedConfig.message)
  }
  const pushArgs = shouldSetUpstream
    ? ['push', '-u', pushRef.remote, `HEAD:refs/heads/${pushRef.branch}`]
    : ['push', pushRef.remote, `HEAD:refs/heads/${pushRef.branch}`]
  const { remoteUrl } = destinationResult.destination
  const { gitSignIn, refusal } = await signInToPush(projectPath, pushRef.remote, remoteUrl, signIn)
  if (refusal !== null) return failedPush('push-failed', refusal)
  const result = await runGit(
    projectPath,
    [...pinnedConfig.args, ...pushArgs],
    networkGitOptions(
      PUSH_TIMEOUT_MS,
      pushEnvironment(pinnedConfig.entries, gitSignIn?.credential ?? null),
    ),
  )
  return result.code === 0
    ? successfulPush(destinationResult.destination, pushedMessage(pushRef, shouldSetUpstream))
    : failedPush('push-failed', withAdvice(result.stderr.trim() || 'Failed to push.', gitSignIn))
}

/**
 * Push the current branch, setting upstream to the selected remote on first push. Git signs in as
 * `signIn` says for the one push URL, and on its own for several.
 */
export async function pushCurrentBranch(
  projectPath: string,
  firstPushRemote?: string,
  pinnedTarget?: GitPinnedPushTarget,
  signIn: GitPushSignIn = gitOwnSignIn,
) {
  if (!(await isGitRepository(projectPath))) {
    return failedPush('not-git-repo', 'Selected folder is not a Git repository.')
  }

  const branchResult = await currentBranch(projectPath)
  if (!branchResult.ok) {
    return failedPush('push-failed', 'Could not read the current Git branch.')
  }
  const branch = branchResult.branch
  if (!branch) {
    return failedPush('no-upstream', 'Cannot push a detached HEAD.')
  }

  if (pinnedTarget && pinnedTarget.sourceBranch !== branch) {
    return failedPush(
      'push-failed',
      'The current branch changed after the Git destination was confirmed.',
    )
  }

  const pushRefResult: GitPushRefReadResult = pinnedTarget
    ? {
        ok: true,
        upstream: { remote: pinnedTarget.remote, branch: pinnedTarget.branch },
        usedFallbackRemote: false,
        replacesUpstream: pinnedTarget.replacesUpstream,
      }
    : await readPushRefWithFallback(projectPath, branch, firstPushRemote)

  if (!pushRefResult.ok) {
    return failedPush('push-failed', pushRefResult.message)
  }
  if (!pushRefResult.upstream) {
    return failedPush('no-upstream', 'Could not resolve a Git push destination.')
  }
  const pushRef = pushRefResult.upstream
  const fetchUpstreamResult = await readUpstreamRef(projectPath, branch)
  if (!fetchUpstreamResult.ok) {
    return failedPush('push-failed', fetchUpstreamResult.message)
  }
  const shouldSetUpstream = fetchUpstreamResult.upstream === null || pushRefResult.replacesUpstream
  return runWithGitNetworkLock(projectPath, () =>
    pushResolvedRef(projectPath, pushRef, shouldSetUpstream, pinnedTarget, signIn),
  )
}

/** Pull the current branch. */
export async function pullCurrentBranch(projectPath: string) {
  const result = await pullCurrentBranchFastForward(projectPath)
  return (
    result.ok
      ? { ok: true, code: 'ok', message: result.message }
      : { ok: false, code: 'pull-failed', message: result.message }
  ) satisfies GitPullResult
}
