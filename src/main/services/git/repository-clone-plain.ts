import type {
  InspectCloneDestinationResult,
  RepositoryCloneProgress,
  RepositoryCloneResult,
} from '@shared/types/repository-clone'
import { batchSshEnvironment } from '../../adapters/git/run-git'
import { platformPath } from '../../platform/platform-services'
import { publishSessionHostEvent } from '../../session-host/session-host-events'
import { beginCloneOperation, CLONE_LOCKED_CONFIG, endCloneOperation } from './repository-clone'
import {
  canonicalClonePathKey,
  claimActiveClonePath,
  claimCloneDirectory,
  type ClaimCloneDirectoryResult,
  isClonePathActive,
  type OwnedCloneDirectory,
  releaseActiveClonePath,
  removeOwnedCloneDirectory,
} from './repository-clone-directory'
import { classifyUrlCloneFailure } from './repository-clone-failure'
import { inspectCloneUrlDestination } from './repository-clone-inspect'
import { createGitCloneProgressParser } from './repository-clone-progress'
import { type ActiveClone, runGitCloneProcess } from './repository-clone-process'
import { type ParsedCloneUrl, parseCloneUrl } from './repository-clone-url'
import { englishGitMessages } from './repository-root'

/*
 * Plain-git URL cloning (#702 story 67) for SSH URLs and unknown HTTPS hosts.
 * Never resolves or passes OpenWaggle provider tokens, disables repository hooks and fsmonitor,
 * restricts protocols to `https:ssh` (never `file` or `ext`), disables interactive prompts, and
 * defaults `GIT_SSH_COMMAND` to `ssh -o BatchMode=yes` when the person chose no SSH command
 * (`GIT_SSH`, `GIT_SSH_COMMAND`, `core.sshCommand`) so SSH cannot hang.
 */

const PLAIN_GIT_ALLOW_PROTOCOL = 'https:ssh'

/** Builds hardened `git clone --progress` arguments and env for plain-git URL clones. */
export function buildPlainGitCloneInvocation(input: {
  readonly cloneUrl: string
  readonly fullPath: string
  readonly allowProtocol?: string
  /** What `batchSshEnvironment` answered: the SSH variables to add, if any. */
  readonly sshEnvironment: Readonly<Record<string, string>>
}) {
  const noHooks = platformPath().join(process.execPath, 'openwaggle-no-hooks')
  const config = [`core.hooksPath=${noHooks}`, ...CLONE_LOCKED_CONFIG]
  const args = [
    ...config.flatMap((entry) => ['-c', entry]),
    'clone',
    '--progress',
    '--',
    input.cloneUrl,
    input.fullPath,
  ]
  const env: Record<string, string> = {
    ...englishGitMessages(),
    ...input.sshEnvironment,
    GIT_ALLOW_PROTOCOL: input.allowProtocol ?? PLAIN_GIT_ALLOW_PROTOCOL,
  }
  return { args, env }
}

export interface ClonePlainUrlInput {
  readonly operationId: string
  readonly url: string
  readonly parentDirectory: string
  readonly folderName: string
}

export interface ClonePlainUrlDependencies {
  readonly inspect: (input: {
    readonly parentDirectory: string
    readonly folderName: string
    readonly parsedUrl: ParsedCloneUrl
  }) => Promise<InspectCloneDestinationResult>
  readonly onProgress: (progress: RepositoryCloneProgress) => void
  readonly allowProtocol?: string
  readonly sshEnvironment?: () => Promise<Record<string, string>>
  readonly claimDirectory?: (fullPath: string) => Promise<ClaimCloneDirectoryResult>
  readonly removeOwnedDirectory?: (directory: OwnedCloneDirectory) => Promise<void>
}

const LIVE_PLAIN_CLONE_DEPENDENCIES: ClonePlainUrlDependencies = {
  inspect: (input) => inspectCloneUrlDestination({ ...input, expectedRepository: null }),
  onProgress: (progress) =>
    publishSessionHostEvent({ kind: 'repository-clone-progress', progress }),
  claimDirectory: claimCloneDirectory,
  removeOwnedDirectory: removeOwnedCloneDirectory,
}

function failed(
  code: Extract<RepositoryCloneResult, { readonly ok: false }>['code'],
  message: string,
) {
  const result: RepositoryCloneResult = { ok: false, code, message }
  return result
}

async function runClaimedPlainClone(input: {
  readonly operationId: string
  readonly parsedUrl: ParsedCloneUrl
  readonly fullPath: string
  readonly active: ActiveClone
  readonly dependencies: ClonePlainUrlDependencies
}) {
  const { operationId, parsedUrl, fullPath, active, dependencies } = input
  const claim = dependencies.claimDirectory ?? claimCloneDirectory
  const removeOwned = dependencies.removeOwnedDirectory ?? removeOwnedCloneDirectory
  if (active.cancelled) return failed('cancelled', 'Clone cancelled.')
  dependencies.onProgress({
    operationId,
    phase: 'starting',
    percent: null,
    message: 'Starting clone…',
  })
  const claimed = await claim(fullPath)
  if (!claimed.ok) {
    return failed(
      claimed.reason === 'already-exists' ? 'folder-exists' : 'invalid-destination',
      claimed.message,
    )
  }
  const owned = claimed.directory
  if (active.cancelled) {
    await removeOwned(owned)
    return failed('cancelled', 'Clone cancelled.')
  }
  const parser = createGitCloneProgressParser(operationId, null, dependencies.onProgress)
  const invocation = buildPlainGitCloneInvocation({
    cloneUrl: parsedUrl.normalizedUrl,
    fullPath,
    ...(dependencies.allowProtocol === undefined
      ? {}
      : { allowProtocol: dependencies.allowProtocol }),
    sshEnvironment: await (dependencies.sshEnvironment ?? batchSshEnvironment)(),
  })
  return runGitCloneProcess({
    invocation,
    fullPath,
    active,
    parser,
    owned,
    removeOwned,
    classifyFailure: ({ result, stderrTail }) =>
      classifyUrlCloneFailure({
        host: parsedUrl.host,
        displayName: parsedUrl.displayName,
        transport: parsedUrl.transport,
        result,
        stderrTail,
        cancelled: active.cancelled,
      }),
  })
}

/** Clones an SSH or unknown-host HTTPS Git URL without touching any OpenWaggle provider token. */
export async function clonePlainUrlWith(
  input: ClonePlainUrlInput,
  dependencies: ClonePlainUrlDependencies,
) {
  const parsedUrl = parseCloneUrl(input.url)
  if (!parsedUrl.ok) return failed('invalid-destination', parsedUrl.reason)
  const inspected = await dependencies.inspect({
    parentDirectory: input.parentDirectory,
    folderName: input.folderName,
    parsedUrl,
  })
  if (inspected.status === 'invalid') return failed('invalid-destination', inspected.reason)
  const fullPath = inspected.fullPath
  const pathKey = await canonicalClonePathKey(fullPath)
  if (isClonePathActive(pathKey)) {
    return failed('folder-exists', 'A clone into this folder is already in progress.')
  }
  if (inspected.status === 'occupied') return failed('folder-exists', inspected.reason)
  if (inspected.status === 'existing-clone') {
    const existing: RepositoryCloneResult = { ok: true, projectPath: fullPath, cloned: false }
    return existing
  }
  if (!claimActiveClonePath(pathKey)) {
    return failed('folder-exists', 'A clone into this folder is already in progress.')
  }
  const active = beginCloneOperation(input.operationId)
  try {
    return await runClaimedPlainClone({
      operationId: input.operationId,
      parsedUrl,
      fullPath,
      active,
      dependencies,
    })
  } finally {
    endCloneOperation(input.operationId, active)
    releaseActiveClonePath(pathKey)
  }
}

export function clonePlainUrl(
  input: ClonePlainUrlInput,
  onProgress?: (progress: RepositoryCloneProgress) => void,
) {
  if (onProgress === undefined) return clonePlainUrlWith(input, LIVE_PLAIN_CLONE_DEPENDENCIES)
  return clonePlainUrlWith(input, { ...LIVE_PLAIN_CLONE_DEPENDENCIES, onProgress })
}
