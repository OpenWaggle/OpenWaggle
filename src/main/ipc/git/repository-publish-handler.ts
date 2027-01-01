import type {
  RepositoryPublishConfirmation,
  RepositoryPublishPrepareResult,
  RepositoryPublishResult,
  RepositoryPublishWindowOperation,
} from '@shared/types/repository-publish'
import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import { GuiSessionCommandNotAttachedError } from '../../application/gui-session-command'
import { invokeConfiguredHostUi } from '../../application/gui-session-command-router'
import { browserWindowFromWebContents, showMessageBox } from '../../desktop-ui'
import { createLogger } from '../../logger'
import type { IpcInvocation } from '../../ports/desktop-shell/ipc-transport'
import { RelayedHostResult, relayingHandle } from '../typed-ipc'

const logger = createLogger('repository-publish')

class ConfirmationDialogError extends Data.TaggedError('ConfirmationDialogError')<{
  readonly cause: unknown
}> {}

/*
 * Desktop confirmation gate for publishing a local repository (#702 story 68).
 * Creating a remote repository and pushing are irreversible writes, so the renderer can only call
 * `source-control:publish-repository` with `inspect` or `publish`. For `publish`, this handler
 * asks the Session Host to `prepare` a confirmation prompt, shows a native warning dialog starting
 * on Cancel, and invokes Host `confirm` only after explicit approval.
 */

const UNCONFIRMED: RepositoryPublishResult = {
  status: 'failed',
  code: 'unknown',
  message:
    'OpenWaggle could not ask you to confirm publishing this repository, so nothing was created or pushed. Try again.',
}

function isPrepareResult(value: unknown): value is RepositoryPublishPrepareResult {
  return (
    typeof value === 'object' &&
    value !== null &&
    'status' in value &&
    (value.status === 'confirm' || value.status === 'refused')
  )
}

function confirmPublishDialog(event: IpcInvocation, confirmation: RepositoryPublishConfirmation) {
  return Effect.tryPromise({
    try: () =>
      showMessageBox(browserWindowFromWebContents(event.sender), {
        type: 'warning',
        title: confirmation.title,
        message: confirmation.message,
        detail: confirmation.detail,
        buttons: ['Cancel', confirmation.confirmLabel],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      }),
    catch: (cause) => new ConfirmationDialogError({ cause }),
  }).pipe(Effect.map((answer) => answer.response === 1))
}

function inspectEffect(
  operation: Extract<RepositoryPublishWindowOperation, { readonly action: 'inspect' }>,
) {
  return Effect.gen(function* () {
    const inspected = yield* Effect.promise(() =>
      invokeConfiguredHostUi('source-control:repository-publish', [
        {
          action: 'inspect',
          projectPath: operation.projectPath,
          ...(operation.includeOwners === undefined
            ? {}
            : { includeOwners: operation.includeOwners }),
        },
      ]),
    )
    if (!inspected.handled) return yield* Effect.fail(new GuiSessionCommandNotAttachedError())
    return new RelayedHostResult(inspected.result)
  })
}

function publishEffect(
  event: IpcInvocation,
  operation: Extract<RepositoryPublishWindowOperation, { readonly action: 'publish' }>,
) {
  return Effect.gen(function* () {
    const prepared = yield* Effect.promise(() =>
      invokeConfiguredHostUi('source-control:repository-publish', [
        { action: 'prepare', request: operation.request },
      ]),
    )
    if (!prepared.handled) return yield* Effect.fail(new GuiSessionCommandNotAttachedError())
    const candidate = prepared.result
    if (!isPrepareResult(candidate)) return UNCONFIRMED
    if (candidate.status === 'refused') {
      const failed: RepositoryPublishResult = {
        status: 'failed',
        code: candidate.code,
        message: candidate.message,
      }
      return failed
    }
    const confirmation = yield* confirmPublishDialog(event, candidate.confirmation).pipe(
      Effect.catchTag('ConfirmationDialogError', (error) =>
        Effect.sync(() => {
          logger.warn('Could not show repository publish confirmation dialog', {
            host: operation.request.host,
            error: error.cause instanceof Error ? error.cause.message : String(error.cause),
          })
          return 'unconfirmed' as const
        }),
      ),
    )
    if (confirmation === 'unconfirmed') return UNCONFIRMED
    if (!confirmation) {
      const cancelled: RepositoryPublishResult = {
        status: 'cancelled',
        message: 'Nothing was created or pushed.',
      }
      return cancelled
    }
    const confirmed = yield* Effect.promise(() =>
      invokeConfiguredHostUi('source-control:repository-publish', [
        { action: 'confirm', request: operation.request, expected: candidate.expected },
      ]),
    )
    if (!confirmed.handled) return yield* Effect.fail(new GuiSessionCommandNotAttachedError())
    return new RelayedHostResult(confirmed.result)
  })
}

function handleRepositoryPublish(
  event: IpcInvocation,
  operation: RepositoryPublishWindowOperation,
) {
  if (typeof operation !== 'object' || operation === null) {
    const invalid: RepositoryPublishResult = {
      status: 'failed',
      code: 'invalid-input',
      message: 'Invalid repository publish request.',
    }
    return Effect.succeed(invalid)
  }
  if (operation.action === 'inspect') return inspectEffect(operation)
  if (operation.action === 'publish') return publishEffect(event, operation)
  const invalid: RepositoryPublishResult = {
    status: 'failed',
    code: 'invalid-input',
    message: 'Unsupported repository publish action.',
  }
  return Effect.succeed(invalid)
}

export function registerRepositoryPublishHandler() {
  relayingHandle('source-control:publish-repository', (event, operation) =>
    handleRepositoryPublish(event, operation),
  )
}
