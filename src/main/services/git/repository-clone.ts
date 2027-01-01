import { normalizeCloneRepositoryIdentity } from '@shared/schemas/repository-clone'
import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import type {
  InspectCloneDestinationResult,
  RepositoryCloneDestinationInput,
  RepositoryCloneProgress,
  RepositoryCloneResult,
} from '@shared/types/repository-clone'
import { repositoryWebPath } from '@shared/utils/change-request-url'
import { platformPath } from '../../platform/platform-services'
import { publishSessionHostEvent } from '../../session-host/session-host-events'
import { type GitHostCredential, gitHostCredentialEnvironment } from './git-host-credential'
import {
  classifyCloneFailure,
  type CloneSignInResolution,
  resolveCloneSignIn,
} from './repository-clone-failure'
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
import { inspectCloneDestination } from './repository-clone-inspect'
import { createGitCloneProgressParser } from './repository-clone-progress'
import { type ActiveClone, runGitCloneProcess } from './repository-clone-process'
import { englishGitMessages } from './repository-root'

export { classifyCloneFailure } from './repository-clone-failure'
export type { CloneSignInResolution } from './repository-clone-failure'

/*
 * Reusable Host repository clone service (issue #702 story 69, reusable by story 67):
 * clones over HTTPS with the provider's credential helper, forces English Git output, tracks
 * in-flight destinations, atomically claims fresh destination directories before cloning so
 * cleanup never deletes pre-existing folders, streams structured progress, and classifies
 * failures into plain messages.
 */

const EARLY_CANCELLATION_LIMIT = 64

export const CLONE_LOCKED_CONFIG = [
  'core.fsmonitor=false',
  'core.alternateRefsCommand=',
  'fetch.recurseSubmodules=false',
  'submodule.recurse=false',
  'gc.auto=0',
  'maintenance.auto=false',
] as const

const activeClones = new Map<string, ActiveClone>()
const earlyCloneCancellations = new Set<string>()

export function beginCloneOperation(operationId: string) {
  const cancelled = earlyCloneCancellations.delete(operationId)
  const controller = new AbortController()
  if (cancelled) controller.abort()
  const active: ActiveClone = { controller, cancelled }
  activeClones.set(operationId, active)
  return active
}

/** Drops a remembered cancel that no clone consumed. */
export function forgetEarlyCloneCancellation(operationId: string) {
  earlyCloneCancellations.delete(operationId)
}

export function endCloneOperation(operationId: string, active: ActiveClone) {
  if (activeClones.get(operationId) === active) activeClones.delete(operationId)
}

/**
 * Cancels an active repository clone by `operationId`. Returns true when an active clone was
 * aborted; an early cancel is remembered so a clone starting right after cancels immediately.
 */
export function cancelRepositoryClone(operationId: string) {
  const active = activeClones.get(operationId)
  if (active !== undefined) {
    active.cancelled = true
    active.controller.abort()
    return true
  }
  earlyCloneCancellations.add(operationId)
  if (earlyCloneCancellations.size > EARLY_CANCELLATION_LIMIT) {
    const oldest = earlyCloneCancellations.values().next()
    if (!oldest.done) earlyCloneCancellations.delete(oldest.value)
  }
  return false
}

/** Canonical HTTPS clone URL for a validated GitHub, GitLab, or TanStack Source repository. */
export function httpsCloneUrl(repository: SourceControlRepositoryIdentity) {
  const normalized = normalizeCloneRepositoryIdentity(repository)
  if (normalized === null) {
    throw new Error('Invalid repository host, owner, or name for clone URL.')
  }
  return `https://${normalized.host}${repositoryWebPath(normalized)}.git`
}

/** Builds the hardened `git clone --progress` arguments and English-locale environment. */
export function buildCloneGitInvocation(input: {
  readonly cloneUrl: string
  readonly fullPath: string
  readonly credential: GitHostCredential | null
  readonly allowProtocol?: string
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
    ...gitHostCredentialEnvironment(input.credential),
    GIT_ALLOW_PROTOCOL: input.allowProtocol ?? 'https',
  }
  return { args, env }
}

export interface CloneRepositoryInput extends RepositoryCloneDestinationInput {
  readonly operationId: string
}

export interface CloneRepositoryDependencies {
  readonly inspect: (
    input: RepositoryCloneDestinationInput,
  ) => Promise<InspectCloneDestinationResult>
  readonly resolveSignIn: (
    repository: SourceControlRepositoryIdentity,
  ) => Promise<CloneSignInResolution>
  readonly cloneUrl: (repository: SourceControlRepositoryIdentity) => string
  readonly allowProtocol?: string
  readonly onProgress: (progress: RepositoryCloneProgress) => void
  readonly claimDirectory?: (fullPath: string) => Promise<ClaimCloneDirectoryResult>
  readonly removeOwnedDirectory?: (directory: OwnedCloneDirectory) => Promise<void>
}

const LIVE_CLONE_DEPENDENCIES: CloneRepositoryDependencies = {
  inspect: inspectCloneDestination,
  resolveSignIn: resolveCloneSignIn,
  cloneUrl: httpsCloneUrl,
  onProgress: (progress) =>
    publishSessionHostEvent({ kind: 'repository-clone-progress', progress }),
  claimDirectory: claimCloneDirectory,
  removeOwnedDirectory: removeOwnedCloneDirectory,
}

function failedClone(
  code: Extract<RepositoryCloneResult, { readonly ok: false }>['code'],
  message: string,
) {
  const failed: RepositoryCloneResult = { ok: false, code, message }
  return failed
}

function cancelledResult() {
  return failedClone('cancelled', 'Clone cancelled.')
}

async function runClaimedClone(input: {
  readonly operationId: string
  readonly repository: SourceControlRepositoryIdentity
  readonly fullPath: string
  readonly active: ActiveClone
  readonly dependencies: CloneRepositoryDependencies
}) {
  const { operationId, repository, fullPath, active, dependencies } = input
  const claim = dependencies.claimDirectory ?? claimCloneDirectory
  const removeOwned = dependencies.removeOwnedDirectory ?? removeOwnedCloneDirectory
  if (active.cancelled) return cancelledResult()
  dependencies.onProgress({
    operationId,
    phase: 'starting',
    percent: null,
    message: 'Starting clone…',
  })
  const signIn = await dependencies.resolveSignIn(repository)
  if (active.cancelled) return cancelledResult()
  const claimed = await claim(fullPath)
  if (!claimed.ok) {
    return failedClone(
      claimed.reason === 'already-exists' ? 'folder-exists' : 'invalid-destination',
      claimed.message,
    )
  }
  const owned = claimed.directory
  if (active.cancelled) {
    await removeOwned(owned)
    return cancelledResult()
  }
  const secret = signIn.credential?.token ?? null
  const parser = createGitCloneProgressParser(operationId, secret, dependencies.onProgress)
  const invocation = buildCloneGitInvocation({
    cloneUrl: dependencies.cloneUrl(repository),
    fullPath,
    credential: signIn.credential,
    ...(dependencies.allowProtocol === undefined
      ? {}
      : { allowProtocol: dependencies.allowProtocol }),
  })
  return runGitCloneProcess({
    invocation,
    fullPath,
    active,
    parser,
    owned,
    removeOwned,
    classifyFailure: ({ result, stderrTail }) =>
      classifyCloneFailure({
        repository,
        signIn,
        result,
        stderrTail,
        cancelled: active.cancelled,
      }),
  })
}

/**
 * Clones a repository into `parentDirectory`/`folderName` (or adopts an existing clone of the
 * exact same repository), streaming progress and cleaning up only the fresh directory created by
 * this call on cancel or error.
 */
export async function cloneRepositoryWith(
  input: CloneRepositoryInput,
  dependencies: CloneRepositoryDependencies,
) {
  const repository = normalizeCloneRepositoryIdentity(input.repository)
  if (repository === null) {
    return failedClone('invalid-destination', 'Invalid repository host, owner, or name.')
  }
  const inspected = await dependencies.inspect({ ...input, repository })
  if (inspected.status === 'invalid') {
    return failedClone('invalid-destination', inspected.reason)
  }
  const fullPath = inspected.fullPath
  const pathKey = await canonicalClonePathKey(fullPath)
  // Refuse before adopting `existing-clone` so a second call mid-clone never adopts a half-cloned repo.
  if (isClonePathActive(pathKey)) {
    return failedClone('folder-exists', 'A clone into this folder is already in progress.')
  }
  if (inspected.status === 'occupied') {
    return failedClone('folder-exists', inspected.reason)
  }
  if (inspected.status === 'existing-clone') {
    const existing: RepositoryCloneResult = {
      ok: true,
      projectPath: fullPath,
      cloned: false,
    }
    return existing
  }
  if (!claimActiveClonePath(pathKey)) {
    return failedClone('folder-exists', 'A clone into this folder is already in progress.')
  }
  const active = beginCloneOperation(input.operationId)
  try {
    return await runClaimedClone({
      operationId: input.operationId,
      repository,
      fullPath,
      active,
      dependencies,
    })
  } finally {
    endCloneOperation(input.operationId, active)
    releaseActiveClonePath(pathKey)
  }
}

/** Live Host repository clone entrypoint (reusable across Pull requests and Clone dialog). */
export function cloneRepository(
  input: CloneRepositoryInput,
  onProgress?: (progress: RepositoryCloneProgress) => void,
) {
  if (onProgress === undefined) return cloneRepositoryWith(input, LIVE_CLONE_DEPENDENCIES)
  return cloneRepositoryWith(input, { ...LIVE_CLONE_DEPENDENCIES, onProgress })
}
