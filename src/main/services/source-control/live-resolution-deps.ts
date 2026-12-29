import { namedGroups } from '@shared/utils/regex-named-groups'
import type { SourceControlProviderId } from '@shared/types/change-request'
import { sourceControlHostKey } from '@shared/types/source-control'
import { exitedCleanly, runChildProcess } from '../../adapters/git/child-process-run'
import { networkGitOptions, runGit } from '../../adapters/git/run-git'
import { readProjectSourceControlConfig } from '../../config/project-source-control-config'
import { getSourceControlCliEnv } from '../../env'
import { createLogger } from '../../logger'
import { listGitRemotes, resolvePrimaryRemote } from '../git/primary-remote'
import { readSourceControlCliHosts } from './cli-host-config'
import type {
  SourceControlRemoteResolutionDeps,
  SourceControlResolutionPreferences,
} from './source-control-remote-resolution'

const CREDENTIAL_HELPER_LINE = /^credential\.(?<url>.+)\.helper\s+(?<helper>.+)$/u

const logger = createLogger('source-control-resolution')

const SSH_CONFIG_TIMEOUT_MS = 3_000
const REMOTE_REFS_TIMEOUT_MS = 15_000
/** Enough to see one change-request ref; a huge ref advertisement is cut, not buffered whole. */
const REMOTE_REFS_MAX_BUFFER_BYTES = 4 * 1024 * 1024
const SSH_ALIAS_PATTERN = /^[A-Za-z0-9._-]+$/u

/** Read and update the source-control Settings, whichever process owns them. */
export interface SourceControlPreferencesAccess {
  readonly read: () => Promise<SourceControlResolutionPreferences>
  readonly rememberDetectedHost: (host: string, provider: SourceControlProviderId) => Promise<void>
}

/** `ssh -G` prints the effective config for an alias without connecting. */
export async function resolveSshHostName(alias: string) {
  if (!SSH_ALIAS_PATTERN.test(alias)) return alias
  const printed = await runChildProcess('ssh', ['-G', '--', alias], {
    env: getSourceControlCliEnv(),
    timeoutMs: SSH_CONFIG_TIMEOUT_MS,
  })
  if (!exitedCleanly(printed)) return alias
  const line = printed.stdout.split('\n').find((candidate) => candidate.startsWith('hostname '))
  const hostName = line?.slice('hostname '.length).trim()
  return hostName ? hostName : alias
}

function credentialHelperProvider(helper: string) {
  if (/\bgh(?:\.exe)?\s+auth\s+git-credential\b/u.test(helper)) return 'github' as const
  if (/\bglab(?:\.exe)?\s+auth\s+git-credential\b/u.test(helper)) return 'gitlab' as const
  // `src auth setup-git` writes `node '<bin>/src.mjs' auth git-credential` (or `src.cmd`).
  if (/\bsrc(?:\.mjs|\.cmd)?['"]?\s+auth\s+git-credential\b/u.test(helper)) {
    return 'tanstack-source' as const
  }
  return null
}

/** Per-host `credential.<url>.helper` entries written by `gh auth setup-git`, glab or src. */
export async function readCredentialHelperProviders(workingPath: string) {
  const result = await runGit(workingPath, [
    'config',
    '--get-regexp',
    String.raw`^credential\..+\.helper$`,
  ])
  const providers: Record<string, SourceControlProviderId> = {}
  if (result.code !== 0) return providers
  for (const line of result.stdout.split('\n')) {
    const groups = namedGroups(CREDENTIAL_HELPER_LINE.exec(line.trim()), ['url', 'helper'])
    const provider = groups?.helper ? credentialHelperProvider(groups.helper) : null
    if (!provider || !groups?.url) continue
    try {
      providers[sourceControlHostKey(new URL(groups.url).host)] = provider
    } catch {
      // A helper scoped by something other than a URL names no host.
    }
  }
  return providers
}

/** How long a remote's change-request refs answer is reused, including "none". */
const REMOTE_REFS_CACHE_TTL_MS = 10 * 60_000
const REMOTE_REFS_CACHE_LIMIT = 200

const remoteRefProbes = new Map<
  string,
  { readonly at: number; readonly provider: SourceControlProviderId | null }
>()

/** Forget every remembered remote-refs answer, e.g. when the user asks for a re-check. */
export function forgetRemoteRefProbes() {
  remoteRefProbes.clear()
}

/**
 * Whether a remote advertises GitLab merge-request refs (`refs/merge-requests/*`). Answers are
 * reused for a while, so an undecided host does not cost a network round trip on every status
 * refresh. `refs/pull/*` is shared by GitHub Enterprise, GitHub-synced TanStack Source, Gitea
 * and Forgejo, so it is not probed: an unknown host with no stronger offline signal asks the
 * user once instead of assuming GitHub.
 */
export async function probeRemoteChangeRequestRefs(workingPath: string, remoteName: string) {
  const key = `${workingPath}\0${remoteName}`
  const cached = remoteRefProbes.get(key)
  if (cached && Date.now() - cached.at < REMOTE_REFS_CACHE_TTL_MS) return cached.provider
  const provider = await readRemoteChangeRequestRefs(workingPath, remoteName)
  if (remoteRefProbes.size >= REMOTE_REFS_CACHE_LIMIT) {
    const oldest = remoteRefProbes.keys().next().value
    if (oldest !== undefined) remoteRefProbes.delete(oldest)
  }
  remoteRefProbes.set(key, { at: Date.now(), provider })
  return provider
}

async function readRemoteChangeRequestRefs(workingPath: string, remoteName: string) {
  // ls-remote patterns are globs matched against the end of each ref name.
  const result = await runGit(
    workingPath,
    ['ls-remote', '--refs', '--', remoteName, 'refs/merge-requests/*/head'],
    {
      ...networkGitOptions(REMOTE_REFS_TIMEOUT_MS),
      maxBuffer: REMOTE_REFS_MAX_BUFFER_BYTES,
    },
  )
  const output = result.stdout
  if (result.code !== 0 && output.length === 0) {
    logger.info('Could not read change-request refs from the remote', {
      remoteName,
      error: result.stderr.trim(),
    })
    return null
  }
  if (/\trefs\/merge-requests\/\d+\//u.test(output)) return 'gitlab' as const
  return null
}

export function createLiveSourceControlResolutionDeps(preferences: SourceControlPreferencesAccess) {
  return {
    readPrimaryRemote: resolvePrimaryRemote,
    readRemotes: listGitRemotes,
    readPreferences: preferences.read,
    readProjectDeclarations: async (projectPath) =>
      (await readProjectSourceControlConfig(projectPath)).hosts,
    readCliHosts: () => readSourceControlCliHosts(),
    readCredentialHelpers: readCredentialHelperProviders,
    resolveSshHostName,
    probeRemoteRefs: probeRemoteChangeRequestRefs,
    rememberDetectedHost: preferences.rememberDetectedHost,
  } satisfies SourceControlRemoteResolutionDeps
}
