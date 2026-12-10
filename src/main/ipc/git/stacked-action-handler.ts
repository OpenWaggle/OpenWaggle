import { randomUUID } from 'node:crypto'
import { decodeUnknownOrThrow, Schema } from '@shared/schema'
import { gitRunStackedActionOptionsSchema } from '@shared/schemas/git-requests'
import { WorkingPath } from '@shared/types/brand'
import type { HostBackedGuiChannel } from '@shared/types/host-ui-protocol'
import type { IpcInvokeArgs } from '@shared/types/ipc'
import type {
  GitRunStackedActionOptions,
  GitRunStackedActionResult,
  GitStackedActionConfirmation,
} from '@shared/types/git'
import * as Effect from 'effect/Effect'
import { GuiSessionCommandNotAttachedError } from '../../application/gui-session-command'
import { invokeConfiguredHostUi } from '../../application/gui-session-command-router'
import { browserWindowFromWebContents, showMessageBox } from '../../desktop-ui'
import type { MessageBoxRequest } from '../../ports/desktop-shell/dialogs'
import type { IpcInvocation } from '../../ports/desktop-shell/ipc-transport'
import { routeGitOperationProgress } from '../../session-host/session-host-sessionless-relay'
import { RelayedHostResult, relayingHandle } from '../typed-ipc'
import { broadcastGitWorkingTreeChanged } from './working-tree-change-broadcast'

const confirmationSchema = Schema.Struct({
  title: Schema.String,
  description: Schema.String,
  continueLabel: Schema.String,
})

const planSchema = Schema.Union([
  Schema.Struct({
    ok: Schema.Literal(true),
    targetIdentity: Schema.NullOr(Schema.String),
    confirmation: Schema.NullOr(confirmationSchema),
  }),
  Schema.Struct({ ok: Schema.Literal(false), result: Schema.Unknown }),
])

const runConfirmedSchema = Schema.Union([
  Schema.Struct({ kind: Schema.Literal('ran'), result: Schema.Unknown }),
  Schema.Struct({ kind: Schema.Literal('target-changed') }),
])

const cancelledResult = {
  ok: false,
  phase: 'commit',
  code: 'cancelled',
  message: 'Action cancelled.',
} satisfies GitRunStackedActionResult

const targetChangedResult = {
  ok: false,
  phase: 'commit',
  code: 'unknown',
  message: 'The current branch or push destination changed. Review the action again.',
} satisfies GitRunStackedActionResult

/**
 * A stacked action this window started. `hostOperationId` is the Session Host's id for it, which
 * keys the Host's cancellation and progress; `running` says the Host has been asked to run it.
 */
interface WindowGitOperation {
  readonly hostOperationId: string
  cancelled: boolean
  running: boolean
}

/** Keyed by the sending window and the id the renderer chose, as cancellation was before. */
const windowOperations = new Map<string, WindowGitOperation>()

function operationKey(senderId: number, operationId: string) {
  return `${String(senderId)}:${operationId}`
}

async function invokeHost<C extends HostBackedGuiChannel>(channel: C, args: IpcInvokeArgs<C>) {
  const remote = await invokeConfiguredHostUi(channel, args)
  if (!remote.handled) throw new GuiSessionCommandNotAttachedError()
  return remote.result
}

async function askConfirmation(event: IpcInvocation, copy: GitStackedActionConfirmation) {
  const dialogOptions = {
    type: 'warning',
    buttons: ['Cancel', copy.continueLabel],
    defaultId: 0,
    cancelId: 0,
    message: copy.title,
    detail: copy.description,
  } satisfies MessageBoxRequest
  const confirmation = await showMessageBox(
    browserWindowFromWebContents(event.sender),
    dialogOptions,
  )
  return confirmation.response === 1
}

/**
 * Plans the action in the Session Host, asks the person when the plan says so (ADR 0012), then
 * asks the Host to run it. The Host checks the branch and push destination again under the
 * mutation lock. If they changed since a plan the person never saw, the window plans once more;
 * if they changed after the person confirmed, or again, nothing runs and the person reviews it.
 */
async function planConfirmAndRun(
  event: IpcInvocation,
  workingPath: WorkingPath,
  options: GitRunStackedActionOptions,
  operation: WindowGitOperation,
  replanned = false,
): Promise<RelayedHostResult | GitRunStackedActionResult> {
  const hostOptions = { ...options, operationId: operation.hostOperationId }
  const plan = decodeUnknownOrThrow(
    planSchema,
    await invokeHost('git:stacked-action:plan', [workingPath, hostOptions]),
  )
  if (!plan.ok) return new RelayedHostResult(plan.result)
  if (operation.cancelled) return cancelledResult
  if (plan.confirmation && !(await askConfirmation(event, plan.confirmation))) {
    return cancelledResult
  }
  if (operation.cancelled) return cancelledResult
  operation.running = true
  const outcome = decodeUnknownOrThrow(
    runConfirmedSchema,
    await invokeHost('git:stacked-action:run-confirmed', [
      workingPath,
      hostOptions,
      plan.targetIdentity,
    ]),
  )
  operation.running = false
  if (outcome.kind === 'target-changed') {
    if (plan.confirmation !== null || replanned) return targetChangedResult
    return planConfirmAndRun(event, workingPath, options, operation, true)
  }
  // Stacked actions commit and push, so every window watching the tree re-reads it.
  broadcastGitWorkingTreeChanged(workingPath)
  return new RelayedHostResult(outcome.result)
}

function runStackedActionEffect(event: IpcInvocation, rawPath: unknown, rawOptions: unknown) {
  return Effect.gen(function* () {
    const workingPath = WorkingPath(decodeUnknownOrThrow(Schema.String, rawPath))
    const options = decodeUnknownOrThrow(gitRunStackedActionOptionsSchema, rawOptions)
    const operation: WindowGitOperation = {
      hostOperationId: randomUUID(),
      cancelled: false,
      running: false,
    }
    const key = options.operationId ? operationKey(event.sender.id, options.operationId) : null
    if (key) windowOperations.set(key, operation)
    const stopProgress = routeGitOperationProgress(operation.hostOperationId, (progress) => {
      const sender = event.sender
      if (!options.operationId) return
      if (typeof sender.isDestroyed === 'function' && sender.isDestroyed()) return
      sender.send('git:stacked-action:progress', {
        ...progress,
        operationId: options.operationId,
      })
    })
    return yield* Effect.tryPromise({
      try: () => planConfirmAndRun(event, workingPath, options, operation),
      catch: (error) => error,
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          stopProgress()
          if (key && windowOperations.get(key) === operation) windowOperations.delete(key)
        }),
      ),
    )
  })
}

function cancelStackedActionEffect(event: IpcInvocation, rawOperationId: unknown) {
  return Effect.gen(function* () {
    const operationId = decodeUnknownOrThrow(Schema.String, rawOperationId)
    const operation = windowOperations.get(operationKey(event.sender.id, operationId))
    if (!operation) return false
    operation.cancelled = true
    // Before the run starts, this window stops it itself; once it runs, the Host does.
    if (operation.running) {
      yield* Effect.promise(() =>
        invokeHost('git:stacked-action:cancel', [operation.hostOperationId]),
      )
    }
    return true
  })
}

export function registerGitStackedActionHandlers() {
  relayingHandle('git:stacked-action:cancel', cancelStackedActionEffect)
  relayingHandle('git:stacked-action:run', runStackedActionEffect)
}
