import type { BrowserPreviewControllerState } from '@shared/types/browser-preview'
import type {
  BrowserPreviewAutomationActionEvent,
  BrowserPreviewAutomationConsoleEntry,
  BrowserPreviewAutomationEvaluateInput,
  BrowserPreviewAutomationNetworkEntry,
} from '@shared/types/browser-preview-automation'
import type { WebContents } from 'electron'
import {
  appendBrowserPreviewAutomationAction,
  browserPreviewAutomationActionError,
  replaceBrowserPreviewAutomationAction,
} from './browser-preview-automation-action-timeline'
import { evaluateBrowserPreviewAgentExpression } from '../../browser-preview/browser-preview-agent-expression'
import {
  BrowserPreviewAutomationDeadline,
  type BrowserPreviewAutomationRunOptions,
} from './browser-preview-automation-deadline'
import { ensureBrowserPreviewAutomationDebugger } from './browser-preview-automation-debugger'
import {
  BrowserPreviewAutomationDocumentChangedError,
  withBrowserPreviewDocumentChangeDetection,
} from '../../browser-preview/browser-preview-automation-document-change'
import { BrowserPreviewAutomationInterruptedError } from './browser-preview-automation-interruption'
import {
  sendBrowserPreviewAutomationInputCleanup,
  withExpectedBrowserPreviewAutomationInput,
} from './browser-preview-automation-input-dispatch'
import {
  type BrowserPreviewAutomationControlSession as ControlSession,
  createBrowserPreviewAutomationControlSession,
  disposeBrowserPreviewAutomationControlSession,
  interruptBrowserPreviewAutomationControlSession,
  setBrowserPreviewAutomationController,
  updateBrowserPreviewAutomationPointer,
} from './browser-preview-automation-session'
import { callBrowserPreviewPageFunction } from './browser-preview-page-function-call'
import { ensureBrowserPreviewPlaywrightRuntime } from './browser-preview-playwright-runtime'
import { assertBrowserPreviewContentsAvailable } from './browser-preview-quarantine'
import type { CdpCommandParams } from './browser-preview-cdp-input-params'

export interface BrowserPreviewAutomationPage {
  readonly tabId: string
  readonly contents: WebContents
  readonly onControllerChange?: (state: BrowserPreviewControllerState) => void
}

export interface BrowserPreviewAutomationActionContext {
  readonly signal: AbortSignal
  readonly remainingTimeMs: () => number
  readonly send: (method: string, params?: CdpCommandParams) => Promise<unknown>
  readonly dispatchInput: (method: string, params?: CdpCommandParams) => Promise<unknown>
  /** Cleanup after a partially dispatched input, even when human input invalidated the action. */
  readonly cleanupInput: (method: string, params?: CdpCommandParams) => Promise<unknown>
  /** Runs a self-contained page function with its arguments as data (`callBrowserPreviewPageFunction`). */
  readonly callPageFunction: <Args extends readonly unknown[]>(
    pageFunction: (...args: Args) => unknown,
    ...args: Args
  ) => Promise<unknown>
  /** Evaluates the agent's own expression for the `evaluate` action only. */
  readonly evaluateAgentExpression: (
    input: Pick<
      BrowserPreviewAutomationEvaluateInput,
      'expression' | 'awaitPromise' | 'returnByValue'
    >,
  ) => Promise<unknown>
  readonly ensurePlaywright: () => Promise<void>
  readonly documentGeneration: () => number
  readonly assertCurrentDocument: () => void
  readonly consoleEntries: () => readonly BrowserPreviewAutomationConsoleEntry[]
  readonly networkEntries: () => readonly BrowserPreviewAutomationNetworkEntry[]
  readonly actionTimeline: () => readonly BrowserPreviewAutomationActionEvent[]
}

export interface BrowserPreviewAutomationControlRunOptions extends BrowserPreviewAutomationRunOptions {
  readonly allowDocumentChanges?: boolean
}

export class BrowserPreviewAutomationController {
  private readonly sessions = new Map<string, ControlSession>()

  run<A>(
    page: BrowserPreviewAutomationPage,
    actionName: string,
    use: (context: BrowserPreviewAutomationActionContext) => Promise<A>,
    options: BrowserPreviewAutomationControlRunOptions = {},
  ) {
    const deadline = new BrowserPreviewAutomationDeadline(options)
    let session: ControlSession
    try {
      session = this.getOrCreateSession(page)
    } catch (cause) {
      deadline.dispose()
      const promise: Promise<A> = Promise.reject(cause)
      return promise
    }
    const boundedOperation = session.tail.then(() =>
      this.runExclusive(session, actionName, use, deadline, options.allowDocumentChanges ?? false),
    )
    session.tail = boundedOperation.then(
      () => undefined,
      () => undefined,
    )
    return deadline.race(boundedOperation).finally(() => deadline.dispose())
  }

  dispose(tabId: string) {
    const session = this.sessions.get(tabId)
    if (!session) return
    this.sessions.delete(tabId)
    disposeBrowserPreviewAutomationControlSession(session)
  }

  sendControl(page: BrowserPreviewAutomationPage, method: string, params?: CdpCommandParams) {
    return this.run(page, `control:${method}`, (context) => context.send(method, params))
  }

  releaseForDevTools(tabId: string) {
    this.dispose(tabId)
  }

  private getOrCreateSession(page: BrowserPreviewAutomationPage) {
    assertBrowserPreviewContentsAvailable(page.contents)
    const existing = this.sessions.get(page.tabId)
    if (existing?.contents === page.contents && !existing.disposed) return existing
    if (existing) this.dispose(existing.tabId)
    const session = createBrowserPreviewAutomationControlSession(page, (tabId) =>
      this.dispose(tabId),
    )
    this.sessions.set(page.tabId, session)
    return session
  }

  private assertCurrent(session: ControlSession, epoch: number, documentGeneration: number) {
    assertBrowserPreviewContentsAvailable(session.contents)
    if (session.disposed || session.epoch !== epoch) {
      throw new BrowserPreviewAutomationInterruptedError()
    }
    if (session.documentGeneration !== documentGeneration) {
      throw new BrowserPreviewAutomationDocumentChangedError()
    }
  }

  private async send(
    session: ControlSession,
    epoch: number,
    documentGeneration: number,
    deadline: BrowserPreviewAutomationDeadline,
    method: string,
    params?: CdpCommandParams,
  ) {
    deadline.throwIfAborted()
    this.assertCurrent(session, epoch, documentGeneration)
    await deadline.race(ensureBrowserPreviewAutomationDebugger(session))
    deadline.throwIfAborted()
    this.assertCurrent(session, epoch, documentGeneration)
    const response: unknown = await deadline.race(session.debugger.sendCommand(method, params))
    this.assertCurrent(session, epoch, documentGeneration)
    return response
  }

  private actionContext(
    session: ControlSession,
    epoch: number,
    documentGeneration: number,
    deadline: BrowserPreviewAutomationDeadline,
    allowDocumentChanges: boolean,
  ) {
    const send = (method: string, params?: CdpCommandParams) => {
      const commandDocumentGeneration = allowDocumentChanges
        ? session.documentGeneration
        : documentGeneration
      return this.send(session, epoch, commandDocumentGeneration, deadline, method, params)
    }
    const currentGeneration = () => session.documentGeneration
    const context: BrowserPreviewAutomationActionContext = {
      signal: deadline.signal,
      remainingTimeMs: () => deadline.remainingMs(),
      send,
      dispatchInput: (method, params) => {
        updateBrowserPreviewAutomationPointer(session, params)
        return withExpectedBrowserPreviewAutomationInput(session, method, params, () =>
          send(method, params),
        )
      },
      cleanupInput: (method, params) =>
        withExpectedBrowserPreviewAutomationInput(session, method, params, () =>
          sendBrowserPreviewAutomationInputCleanup(session, method, params),
        ),
      evaluateAgentExpression: (input) =>
        evaluateBrowserPreviewAgentExpression(
          (command) => send(command.method, command.params),
          input,
          deadline.remainingMs(),
        ),
      callPageFunction: (pageFunction, ...args) =>
        withBrowserPreviewDocumentChangeDetection(currentGeneration, () =>
          callBrowserPreviewPageFunction(send, pageFunction, ...args),
        ),
      ensurePlaywright: () =>
        withBrowserPreviewDocumentChangeDetection(currentGeneration, () =>
          ensureBrowserPreviewPlaywrightRuntime(send, (pending) => deadline.race(pending)),
        ),
      documentGeneration: currentGeneration,
      assertCurrentDocument: () => {
        if (session.documentGeneration !== documentGeneration) {
          throw new BrowserPreviewAutomationDocumentChangedError()
        }
      },
      consoleEntries: () => [...session.diagnostics.consoleEntries],
      networkEntries: () => [...session.diagnostics.networkEntries],
      actionTimeline: () => [...session.timeline],
    }
    return context
  }

  private async runExclusive<A>(
    session: ControlSession,
    actionName: string,
    use: (context: BrowserPreviewAutomationActionContext) => Promise<A>,
    deadline: BrowserPreviewAutomationDeadline,
    allowDocumentChanges: boolean,
  ) {
    deadline.throwIfAborted()
    assertBrowserPreviewContentsAvailable(session.contents)
    const action: BrowserPreviewAutomationActionEvent = {
      id: `browser-action-${globalThis.crypto.randomUUID()}`,
      action: actionName,
      status: 'running',
      startedAt: new Date().toISOString(),
    }
    appendBrowserPreviewAutomationAction(session.timeline, action)
    const epoch = session.epoch
    const documentGeneration = session.documentGeneration
    const agentControlled = !actionName.startsWith('control:')
    if (agentControlled) {
      setBrowserPreviewAutomationController(session, {
        kind: 'agent',
        action: actionName,
        pointer: null,
      })
    }
    const interrupt = () => interruptBrowserPreviewAutomationControlSession(session)
    deadline.signal.addEventListener('abort', interrupt, { once: true })
    let previousBackgroundThrottling: boolean | undefined
    let backgroundThrottlingChanged = false
    try {
      previousBackgroundThrottling = session.contents.getBackgroundThrottling()
      session.contents.setBackgroundThrottling(false)
      backgroundThrottlingChanged = true
      const result = await deadline.race(
        Promise.resolve().then(() => {
          deadline.throwIfAborted()
          assertBrowserPreviewContentsAvailable(session.contents)
          return use(
            this.actionContext(session, epoch, documentGeneration, deadline, allowDocumentChanges),
          )
        }),
      )
      deadline.throwIfAborted()
      assertBrowserPreviewContentsAvailable(session.contents)
      if (session.disposed || session.epoch !== epoch) {
        throw new BrowserPreviewAutomationInterruptedError()
      }
      if (!allowDocumentChanges && session.documentGeneration !== documentGeneration) {
        throw new BrowserPreviewAutomationDocumentChangedError()
      }
      replaceBrowserPreviewAutomationAction(session.timeline, {
        ...action,
        status: 'succeeded',
        completedAt: new Date().toISOString(),
      })
      return result
    } catch (error) {
      replaceBrowserPreviewAutomationAction(session.timeline, {
        ...action,
        status:
          session.epoch === epoch &&
          (allowDocumentChanges || session.documentGeneration === documentGeneration)
            ? 'failed'
            : 'interrupted',
        completedAt: new Date().toISOString(),
        error: browserPreviewAutomationActionError(error),
      })
      throw error
    } finally {
      deadline.signal.removeEventListener('abort', interrupt)
      if (agentControlled) setBrowserPreviewAutomationController(session, { kind: 'human' })
      if (
        backgroundThrottlingChanged &&
        previousBackgroundThrottling !== undefined &&
        !session.contents.isDestroyed()
      ) {
        try {
          session.contents.setBackgroundThrottling(previousBackgroundThrottling)
        } catch {
          // Teardown must not replace the action's authoritative result.
        }
      }
    }
  }
}

export const browserPreviewAutomationController = new BrowserPreviewAutomationController()
