import { decodeUnknownExactOrThrow } from '@shared/schema'
import { desktopServiceCommandSchema } from '@shared/schemas/desktop-service'
import {
  DESKTOP_SERVICE_LIMITS,
  type DesktopBrowserOwnerInspection,
  type DesktopCommandEnvelope,
  type DesktopCompletion,
  type DesktopMutationScope,
  type DesktopServiceCommand,
  type DesktopServiceResult,
} from '@shared/types/desktop-service'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import { desktopCommandTouchesFence } from '../application/desktop-service-policy'
import { isReadOnlyDesktopCommand } from '../application/desktop-service-read-only'
import { createLogger } from '../logger'
import {
  type BrowserPreviewAutomationServiceShape,
  BrowserPreviewDefiniteFailureError,
} from '../ports/browser-preview-automation-service'
import { executeDesktopBrowserCommand } from './desktop-browser-executor'
import { desktopCommandLabel } from './desktop-command-labels'
import { makeGuiDesktopMutationFences } from './gui-desktop-mutation-fences'

const logger = createLogger('session-host/desktop-executor')
const INTERRUPTED_READ_MESSAGE = 'The desktop read was interrupted before it finished.'

function causeMessage(cause: Cause.Cause<Error>) {
  const error = Cause.squash(cause)
  return error instanceof Error ? error.message : String(error)
}

/**
 * A read that failed changed nothing, so it fails plainly with its reason, as does an operation the
 * desktop showed failed before acting (`BrowserPreviewDefiniteFailureError`). Any other operation
 * may have acted before it failed, so the Host keeps it uncertain and never replays it; it still
 * names the operation and its reason, the same reason the desktop log shows (#581).
 */
function failedCompletion(
  commandId: string,
  command: DesktopServiceCommand,
  cause: Cause.Cause<Error>,
) {
  const interrupted = Cause.hasInterruptsOnly(cause)
  const reason = interrupted ? 'interrupted' : causeMessage(cause)
  // The desktop showed it failed before it acted, so even an action changed nothing.
  const definite = !interrupted && Cause.squash(cause) instanceof BrowserPreviewDefiniteFailureError
  logger.warn('A desktop operation failed', {
    service: command.service,
    operation: command.operation,
    interrupted,
    error: reason,
  })
  if (!definite && !isReadOnlyDesktopCommand(command)) {
    const label = desktopCommandLabel(command)
    const message = interrupted
      ? `${label} was interrupted before it finished.`
      : `${label} failed: ${reason}`
    return {
      commandId,
      outcome: 'failure',
      uncertain: true,
      message: message.slice(0, DESKTOP_SERVICE_LIMITS.errorLength),
    } satisfies DesktopCompletion
  }
  const message = interrupted ? INTERRUPTED_READ_MESSAGE : reason
  return {
    commandId,
    outcome: 'failure',
    message: message.slice(0, DESKTOP_SERVICE_LIMITS.errorLength),
  } satisfies DesktopCompletion
}

/** Retain this executor for the GUI process lifetime, including Host reconnects. */
export function makeGuiDesktopServiceExecutor(services: {
  readonly browser: BrowserPreviewAutomationServiceShape
  readonly acquireBrowserMutationFence: (scope: DesktopMutationScope) => Promise<() => void>
  readonly deleteBrowserOwner: (ownerKey: string) => Promise<void>
  readonly inspectBrowserOwner: (ownerKey: string) => DesktopBrowserOwnerInspection
}) {
  const running = new Map<
    string,
    {
      readonly controller: AbortController
      readonly command: DesktopServiceCommand
      readonly settled: Promise<void>
    }
  >()
  const finished = new Set<string>()
  const fences = makeGuiDesktopMutationFences({
    acquireBrowserMutationFence: services.acquireBrowserMutationFence,
    drainBrowser: async (record) => {
      await Promise.all(
        [...running.values()]
          .filter((entry) => desktopCommandTouchesFence(entry.command, record))
          .map((entry) => entry.settled),
      )
    },
  })

  function dispatch(command: DesktopServiceCommand) {
    if (command.service === 'fence') {
      return Effect.tryPromise({
        try: () => {
          return fences.acknowledge(command.record)
        },
        catch: () => new Error('Could not acquire the desktop mutation fence.'),
      }).pipe(Effect.as({ service: 'fence' as const, operation: 'acquire' as const, value: null }))
    }
    if (command.operation === 'deleteOwner') {
      return Effect.tryPromise({
        try: () => services.deleteBrowserOwner(command.ownerKey),
        catch: () => new Error('Could not dispose this Session browser previews.'),
      }).pipe(
        Effect.as({ service: 'browser' as const, operation: 'deleteOwner' as const, value: null }),
      )
    }
    if (command.operation === 'inspectOwner') {
      return Effect.sync(() => ({
        service: 'browser' as const,
        operation: 'inspectOwner' as const,
        value: services.inspectBrowserOwner(command.ownerKey),
      }))
    }
    return executeDesktopBrowserCommand(services.browser, command)
  }

  async function execute(envelope: DesktopCommandEnvelope, leaseId: string) {
    const failure = (message: string) =>
      ({ commandId: envelope.commandId, outcome: 'failure', message }) satisfies DesktopCompletion
    if (envelope.leaseId !== leaseId || envelope.deadline <= Date.now()) {
      return failure('The desktop command lease or deadline is stale.')
    }
    if (running.has(envelope.commandId) || finished.has(envelope.commandId)) {
      return failure('The desktop command was already dispatched.')
    }
    if (running.size >= DESKTOP_SERVICE_LIMITS.pendingCommands) {
      return failure('The desktop executor is full.')
    }
    let command: DesktopServiceCommand
    try {
      command = decodeUnknownExactOrThrow(desktopServiceCommandSchema, envelope.command)
    } catch {
      return failure('The desktop command did not match the supported schema.')
    }
    if (fences.blocks(command)) {
      return failure('This Session or Workspace has an active desktop mutation fence.')
    }
    const controller = new AbortController()
    const settled = Promise.withResolvers<void>()
    running.set(envelope.commandId, { controller, command, settled: settled.promise })
    const timeout = setTimeout(
      () => controller.abort(),
      Math.max(1, envelope.deadline - Date.now()),
    )
    timeout.unref?.()
    try {
      const effect: Effect.Effect<DesktopServiceResult, Error> = dispatch(command)
      const exit = await Effect.runPromiseExit(effect, { signal: controller.signal })
      if (Exit.isSuccess(exit)) {
        return { commandId: envelope.commandId, outcome: 'success', result: exit.value } as const
      }
      return failedCompletion(envelope.commandId, command, exit.cause)
    } finally {
      clearTimeout(timeout)
      running.delete(envelope.commandId)
      settled.resolve()
      finished.add(envelope.commandId)
      if (finished.size > DESKTOP_SERVICE_LIMITS.pendingCommands) {
        const oldest = finished.values().next().value
        if (oldest !== undefined) finished.delete(oldest)
      }
    }
  }

  return {
    guiInstanceId: globalThis.crypto.randomUUID(),
    isIdle: () => running.size === 0,
    execute,
    reconcile: fences.reconcile,
    hasActiveFences: fences.hasActive,
    cancel: (commandId: string) => running.get(commandId)?.controller.abort(),
    cancelCommands: () => {
      for (const entry of running.values()) entry.controller.abort()
    },
  }
}

export type GuiDesktopServiceExecutor = ReturnType<typeof makeGuiDesktopServiceExecutor>
