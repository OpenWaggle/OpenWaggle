import { matchBy } from '@openwaggle/ts-match'
import { normalizeCloneRepositoryIdentity } from '@shared/schemas/repository-clone'
import {
  SOURCE_CONTROL_PROVIDER_NAMES,
  type SourceControlRepositoryIdentity,
} from '@shared/types/change-request'
import {
  CLONE_OPENING_SESSION_MESSAGE,
  type CloneAndWorkOnResult,
  type InspectCloneDestinationResult,
  type RepositoryCloneOperation,
  type RepositoryCloneOperationResult,
  type RepositoryCloneResult,
} from '@shared/types/repository-clone'
import * as Effect from 'effect/Effect'
import { realPathAsStored } from '../adapters/filesystem/real-path-as-stored'
import { createLogger } from '../logger'
import { runPlatformEffect } from '../platform/platform-services'
import type { ChangeRequestSessionWorkspaces } from '../ports/change-request-session-workspaces'
import type { LinkedChangeRequestRepository } from '../ports/linked-change-request-repository'
import { SettingsService } from '../services/settings-service'
import type { GitSignIn } from '../services/git/git-host-credential'
import {
  cancelRepositoryClone,
  cloneRepository,
  type CloneRepositoryInput,
} from '../services/git/repository-clone'
import { resolveCloneSignIn } from '../services/git/repository-clone-failure'
import { inspectCloneDestination } from '../services/git/repository-clone-inspect'
import {
  type ChangeRequestPageBackend,
  sameRepository,
} from '../services/source-control/change-request-page-backend'
import { requestTarget } from '../services/source-control/change-request-url-target'
import { isDecidedProviderHost } from '../services/source-control/provider-token-check'
import { publishSessionHostEvent } from '../session-host/session-host-events'
import { workOnChangeRequest } from './change-request-work-on'
import {
  cancelTrackedOrForegroundClone,
  runBackgroundRepositoryCloneOperation,
} from './repository-clone-background-operations'

/*
 * Application orchestration for cloning a repository from OpenWaggle (#702 story 69, reusable
 * by story 67): validates host trust and request identity, inspects destinations, clones (or
 * adopts an existing clone) with abort forwarding, persists the folder as a project and remembers
 * the parent directory in Settings, refreshes the project catalogue, and optionally continues
 * directly into "Work on this".
 */

const logger = createLogger('change-request-clone-and-work-on')
const COMPLETE_PERCENT = 100

/**
 * Adds `projectPath` to `recentProjects` and saves `parentDirectory` as `lastCloneParentDirectory`
 * in Settings, then drops any stale catalogue entry for that path.
 */
function registerClonedProject(
  projectPath: string,
  parentDirectory: string,
  forgetProject: ((path: string) => void) | undefined,
) {
  return Effect.gen(function* () {
    const canonicalPath = yield* Effect.promise(() =>
      runPlatformEffect(realPathAsStored(projectPath)).catch(() => projectPath),
    )
    const settings = yield* SettingsService
    const current = yield* settings.get()
    const recentProjects = [
      canonicalPath,
      ...current.recentProjects.filter((entry) => entry !== canonicalPath && entry !== projectPath),
    ]
    yield* settings.update({
      recentProjects,
      lastCloneParentDirectory: parentDirectory.trim(),
    })
    forgetProject?.(projectPath)
    forgetProject?.(canonicalPath)
    return canonicalPath
  }).pipe(Effect.uninterruptible)
}

type CloneTargetAuthorization =
  | { readonly ok: true; readonly repository: SourceControlRepositoryIdentity }
  | { readonly ok: false; readonly failure: Extract<RepositoryCloneResult, { readonly ok: false }> }

function deniedTarget(
  code: Extract<RepositoryCloneResult, { readonly ok: false }>['code'],
  message: string,
) {
  const denied: CloneTargetAuthorization = { ok: false, failure: { ok: false, code, message } }
  return denied
}

async function authorizeCloneTarget(
  operation: Extract<RepositoryCloneOperation, { readonly action: 'clone' | 'clone-and-work-on' }>,
  backend: ChangeRequestPageBackend,
) {
  const repository = normalizeCloneRepositoryIdentity(operation.repository)
  if (repository === null) {
    return deniedTarget('invalid-destination', 'Invalid repository host, owner, or name.')
  }
  if (operation.action === 'clone-and-work-on') {
    const target = await requestTarget({ url: operation.url }, backend.access)
    if ('ok' in target) {
      return deniedTarget('invalid-destination', target.message)
    }
    if (!sameRepository(target.repository, repository)) {
      return deniedTarget(
        'invalid-destination',
        'The request URL does not match the repository selected to clone.',
      )
    }
  }
  const decided = await isDecidedProviderHost(
    backend.access(),
    repository.provider,
    repository.host,
  ).catch(() => false)
  if (!decided) {
    const providerName = SOURCE_CONTROL_PROVIDER_NAMES[repository.provider]
    return deniedTarget(
      'no-access',
      `OpenWaggle will not clone from ${repository.host} because it is not configured as a ${providerName} host. Add ${repository.host} in Settings > Connections > Source control first.`,
    )
  }
  const allowed: CloneTargetAuthorization = { ok: true, repository }
  return allowed
}

function runInterruptibleClone(
  input: CloneRepositoryInput,
  cloneFn: (input: CloneRepositoryInput) => Promise<RepositoryCloneResult> = cloneRepository,
) {
  return Effect.promise((signal) => {
    const onAbort = () => {
      cancelRepositoryClone(input.operationId)
    }
    if (signal.aborted) onAbort()
    else signal.addEventListener('abort', onAbort, { once: true })
    return cloneFn(input).finally(() => {
      signal.removeEventListener('abort', onAbort)
    })
  })
}

function cloneAndRegister(
  operation: Extract<RepositoryCloneOperation, { readonly action: 'clone' | 'clone-and-work-on' }>,
  backend: ChangeRequestPageBackend,
) {
  return Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      const authorized = yield* restore(
        Effect.promise(() => authorizeCloneTarget(operation, backend)),
      )
      if (!authorized.ok) return authorized.failure
      const cloned = yield* restore(
        runInterruptibleClone({
          operationId: operation.operationId,
          parentDirectory: operation.parentDirectory,
          folderName: operation.folderName,
          repository: authorized.repository,
        }),
      )
      if (!cloned.ok) return cloned
      // Once `git clone` exits 0, keep registration uninterruptible so a disconnect never leaves
      // an unregistered clone on disk.
      const registered = yield* registerClonedProject(
        cloned.projectPath,
        operation.parentDirectory,
        backend.forgetProject,
      ).pipe(
        Effect.catch((cause) =>
          Effect.sync(() => {
            logger.warn('Cloned repository could not be added to Settings', {
              projectPath: cloned.projectPath,
              error: String(cause),
            })
            return null
          }),
        ),
      )
      if (registered === null) {
        const failure: RepositoryCloneResult = {
          ok: false,
          code: 'unknown',
          message:
            'The repository is ready on disk, but OpenWaggle could not save it as a project. Try again.',
        }
        return failure
      }
      const success: RepositoryCloneResult = {
        ok: true,
        projectPath: registered,
        cloned: cloned.cloned,
      }
      return success
    }),
  )
}

async function cloneWorkOnSignIn(repository: SourceControlRepositoryIdentity) {
  const signIn = await resolveCloneSignIn(repository)
  const resolved: GitSignIn = {
    credential: signIn.credential,
    advice: signIn.missingHint,
  }
  return resolved
}

function cloneAndWorkOn(
  operation: Extract<RepositoryCloneOperation, { readonly action: 'clone-and-work-on' }>,
  backend: ChangeRequestPageBackend,
) {
  return Effect.gen(function* () {
    const cloned = yield* cloneAndRegister(operation, backend)
    if (!cloned.ok) {
      const failed: CloneAndWorkOnResult = {
        status: 'clone-failed',
        code: cloned.code,
        message: cloned.message,
      }
      return failed
    }
    publishSessionHostEvent({
      kind: 'repository-clone-progress',
      progress: {
        operationId: operation.operationId,
        phase: 'checking-out',
        percent: COMPLETE_PERCENT,
        message: CLONE_OPENING_SESSION_MESSAGE,
      },
    })
    const started = yield* workOnChangeRequest(operation.url, backend, {
      gitSignIn: (repository) => Effect.promise(() => cloneWorkOnSignIn(repository)),
    })
    if (started.status === 'refused') {
      const refused: CloneAndWorkOnResult = {
        status: 'work-on-refused',
        reason: started.reason,
        message: started.message,
        projectPath: cloned.projectPath,
      }
      return refused
    }
    const result: CloneAndWorkOnResult = {
      status: 'started',
      sessionId: started.sessionId,
      projectPath: started.projectPath,
      branch: started.branch,
      pushesToRequest: started.pushesToRequest,
      ...(started.warning === undefined ? {} : { warning: started.warning }),
    }
    return result
  })
}

/** Dispatches one `change-requests:repository-clone` operation in the Session Host. */
export function runRepositoryCloneOperation(
  operation: RepositoryCloneOperation,
  backend: ChangeRequestPageBackend,
) {
  return matchBy(operation, 'action')
    .returnType<
      Effect.Effect<
        RepositoryCloneOperationResult,
        unknown,
        SettingsService | ChangeRequestSessionWorkspaces | LinkedChangeRequestRepository
      >
    >()
    .with('inspect', (inspect) =>
      Effect.promise(async () => {
        const repository = normalizeCloneRepositoryIdentity(inspect.repository)
        if (repository === null) {
          const invalid: InspectCloneDestinationResult = {
            status: 'invalid',
            fullPath: null,
            reason: 'Invalid repository host, owner, or name.',
          }
          return invalid
        }
        const result: RepositoryCloneOperationResult = await inspectCloneDestination({
          ...inspect,
          repository,
        })
        return result
      }),
    )
    .with('cancel', (cancel) =>
      Effect.sync(() => {
        const result: RepositoryCloneOperationResult = {
          cancelled: cancelTrackedOrForegroundClone(cancel.operationId),
        }
        return result
      }),
    )
    .with('clone', (clone) => cloneAndRegister(clone, backend))
    .with('clone-and-work-on', (work) => cloneAndWorkOn(work, backend))
    .with(
      'list-hosts',
      'list-repositories',
      'inspect-url',
      'start-clone',
      'list-active',
      'retry',
      'dismiss',
      (background) => runBackgroundRepositoryCloneOperation(background, backend),
    )
    .exhaustive()
}
