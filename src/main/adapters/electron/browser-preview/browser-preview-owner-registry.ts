import { randomUUID } from 'node:crypto'
import type {
  BrowserPreviewOpenRequest,
  BrowserPreviewOpenRequestAck,
  BrowserPreviewOpenRequestCancellation,
  BrowserPreviewOpenRequestInput,
} from '@shared/types/browser-preview-owner'
import type { Event, WebContents, WebContentsDidStartNavigationEventParams } from 'electron'
import { browserWindowFromWebContents } from '../electron-window-policy'
import { BrowserPreviewActionRefusedError } from '../../../ports/browser-preview-automation-service'
import { isTrustedRendererDocument } from '../../../renderer-document-trust'

const DEFAULT_MATERIALIZATION_TIMEOUT_MS = 15_000
const MAX_MATERIALIZATION_TIMEOUT_MS = 60_000
const MAX_REGISTERED_OWNERS = 64
const MAX_PENDING_OPENS = 64

/** A renderer page holding owners, and the one set of listeners that ends them all with it. */
interface OwnerPage {
  readonly ownerKeys: Set<string>
  readonly removeListeners: readonly (() => void)[]
}

interface PendingOpen {
  readonly request: BrowserPreviewOpenRequest
  readonly sender: WebContents
  readonly resolve: () => void
  readonly reject: (error: Error) => void
  readonly timeout: ReturnType<typeof setTimeout>
  readonly removeAbort: () => void
  acknowledged: boolean
  materialized: boolean
}

export interface BrowserPreviewOpenWaitOptions {
  readonly signal?: AbortSignal
  readonly timeoutMs?: number
}

function previewKey(ownerKey: string, previewId: string) {
  return `${ownerKey}\0${previewId}`
}

function materializationTimeout(value: number | undefined) {
  if (value === undefined || !Number.isFinite(value)) {
    return DEFAULT_MATERIALIZATION_TIMEOUT_MS
  }
  return Math.max(1, Math.min(Math.floor(value), MAX_MATERIALIZATION_TIMEOUT_MS))
}

function errorFromUnknown(cause: unknown, fallback: string) {
  return cause instanceof Error ? cause : new Error(fallback)
}

function attemptOwnerCleanup(action: () => void) {
  try {
    action()
  } catch {
    // Continue releasing pending requests after an Electron listener race.
  }
}

/**
 * Binds durable workspace-session keys to trusted renderer processes and coordinates
 * main-to-renderer preview materialization. An open succeeds only after both sides
 * confirm it: the manager owns the native view and the renderer owns the matching tab.
 */
export class BrowserPreviewOwnerRegistry {
  private readonly owners = new Map<string, WebContents>()
  private readonly pages = new Map<WebContents, OwnerPage>()
  private readonly pendingByRequestId = new Map<string, PendingOpen>()
  private readonly pendingRequestByPreview = new Map<string, string>()
  private nextGeneration = 0

  register(ownerKey: string, sender: WebContents) {
    const existing = this.owners.get(ownerKey)
    if (existing === sender) return
    if (existing) throw new Error('This browser-preview owner is already registered.')
    if (this.owners.size >= MAX_REGISTERED_OWNERS) {
      throw new Error('Too many browser-preview owners are registered.')
    }
    if (sender.isDestroyed()) throw new Error('Browser-preview owner has been destroyed.')
    const page = this.pages.get(sender) ?? this.watchPage(sender)
    page.ownerKeys.add(ownerKey)
    this.owners.set(ownerKey, sender)
  }

  /**
   * One set of listeners per page, whatever number of owners it holds: a main window holds every
   * Session it keeps for a Run, tabs, or a pop-out, and four listeners each passed Node's limit of
   * ten per event.
   */
  private watchPage(sender: WebContents) {
    const window = browserWindowFromWebContents(sender)
    if (!window || window.isDestroyed()) {
      throw new Error('Browser-preview owner requires a live window.')
    }
    const ownerKeys = new Set<string>()
    const unregisterAll = () => {
      for (const ownerKey of [...ownerKeys]) this.unregister(ownerKey, sender)
    }
    const onNavigation = (details: Event<WebContentsDidStartNavigationEventParams>) => {
      if (
        details.isMainFrame &&
        !details.isSameDocument &&
        !isTrustedRendererDocument(details.url)
      ) {
        unregisterAll()
      }
    }
    sender.once('destroyed', unregisterAll)
    sender.once('render-process-gone', unregisterAll)
    sender.on('did-start-navigation', onNavigation)
    window.once('closed', unregisterAll)
    const page: OwnerPage = {
      ownerKeys,
      removeListeners: [
        () => sender.removeListener('destroyed', unregisterAll),
        () => sender.removeListener('render-process-gone', unregisterAll),
        () => sender.removeListener('did-start-navigation', onNavigation),
        () => window.removeListener('closed', unregisterAll),
      ],
    }
    this.pages.set(sender, page)
    return page
  }

  unregister(ownerKey: string, sender: WebContents) {
    if (this.owners.get(ownerKey) !== sender) return
    this.owners.delete(ownerKey)
    const page = this.pages.get(sender)
    page?.ownerKeys.delete(ownerKey)
    if (page?.ownerKeys.size === 0) {
      this.pages.delete(sender)
      for (const removeListener of page.removeListeners) attemptOwnerCleanup(removeListener)
    }
    for (const operation of [...this.pendingByRequestId.values()]) {
      if (operation.request.ownerKey !== ownerKey || operation.sender !== sender) continue
      this.reject(
        operation,
        new Error('Browser-preview owner was unregistered.'),
        !sender.isDestroyed(),
      )
    }
  }

  /** A live renderer holds this owner: the Session is open, or retains previews or a Run. */
  isRegistered(ownerKey: string) {
    const owner = this.owners.get(ownerKey)
    return owner !== undefined && !owner.isDestroyed()
  }

  assertRegistered(ownerKey: string, sender: WebContents) {
    if (this.owners.get(ownerKey) !== sender || sender.isDestroyed()) {
      throw new Error('Browser-preview owner is not registered to this renderer.')
    }
  }

  requestOpen(input: BrowserPreviewOpenRequestInput, options: BrowserPreviewOpenWaitOptions = {}) {
    const owner = this.owners.get(input.ownerKey)
    if (!owner || owner.isDestroyed()) {
      return Promise.reject(
        new BrowserPreviewActionRefusedError(
          'No renderer is registered for this browser-preview owner.',
        ),
      ) satisfies Promise<void>
    }
    if (options.signal?.aborted) {
      return Promise.reject(new Error('Browser-preview open was aborted.')) satisfies Promise<void>
    }
    const key = previewKey(input.ownerKey, input.previewId)
    if (this.pendingRequestByPreview.has(key)) {
      return Promise.reject(
        new BrowserPreviewActionRefusedError('This browser preview is already being opened.'),
      ) satisfies Promise<void>
    }
    if (this.pendingByRequestId.size >= MAX_PENDING_OPENS) {
      return Promise.reject(
        new BrowserPreviewActionRefusedError('Too many browser previews are waiting to open.'),
      ) satisfies Promise<void>
    }

    const request: BrowserPreviewOpenRequest = {
      ...input,
      requestId: randomUUID(),
      generation: this.nextRequestGeneration(),
    }
    return new Promise<void>((resolve, reject) => {
      const abort = () => {
        const operation = this.pendingByRequestId.get(request.requestId)
        if (operation) {
          this.reject(operation, new Error('Browser-preview open was aborted.'), true)
        }
      }
      const timeout = setTimeout(() => {
        const operation = this.pendingByRequestId.get(request.requestId)
        if (operation) {
          this.reject(
            operation,
            new Error('Browser preview did not materialize before the timeout.'),
            true,
          )
        }
      }, materializationTimeout(options.timeoutMs))
      const operation: PendingOpen = {
        request,
        sender: owner,
        resolve,
        reject,
        timeout,
        removeAbort: () => options.signal?.removeEventListener('abort', abort),
        acknowledged: false,
        materialized: false,
      }
      this.pendingByRequestId.set(request.requestId, operation)
      this.pendingRequestByPreview.set(key, request.requestId)
      options.signal?.addEventListener('abort', abort, { once: true })
      try {
        owner.send('browser-preview:open-request', request)
      } catch (cause) {
        this.reject(
          operation,
          errorFromUnknown(cause, 'Browser-preview open request could not be sent.'),
          false,
        )
      }
    })
  }

  acknowledge(sender: WebContents, acknowledgment: BrowserPreviewOpenRequestAck) {
    const operation = this.pendingByRequestId.get(acknowledgment.requestId)
    if (!operation) {
      throw new Error('Browser-preview open request is no longer active.')
    }
    if (
      operation.sender !== sender ||
      operation.request.ownerKey !== acknowledgment.ownerKey ||
      operation.request.previewId !== acknowledgment.previewId ||
      operation.request.generation !== acknowledgment.generation
    ) {
      throw new Error('Browser-preview open acknowledgment does not match its trusted request.')
    }
    if (!acknowledgment.success) {
      this.reject(
        operation,
        new Error(acknowledgment.error || 'Renderer could not materialize the browser preview.'),
        true,
      )
      return
    }
    operation.acknowledged = true
    this.resolveIfComplete(operation)
  }

  notifyMaterialized(ownerKey: string, previewId: string, sender: WebContents) {
    const requestId = this.pendingRequestByPreview.get(previewKey(ownerKey, previewId))
    if (!requestId) return
    const operation = this.pendingByRequestId.get(requestId)
    if (!operation || operation.sender !== sender) return
    operation.materialized = true
    this.resolveIfComplete(operation)
  }

  private nextRequestGeneration() {
    this.nextGeneration =
      this.nextGeneration >= Number.MAX_SAFE_INTEGER ? 1 : this.nextGeneration + 1
    return this.nextGeneration
  }

  private resolveIfComplete(operation: PendingOpen) {
    if (!operation.acknowledged || !operation.materialized) return
    this.remove(operation)
    operation.resolve()
  }

  private reject(operation: PendingOpen, error: Error, notifyRenderer: boolean) {
    if (this.pendingByRequestId.get(operation.request.requestId) !== operation) return
    this.remove(operation)
    if (notifyRenderer) this.sendCancellation(operation)
    operation.reject(error)
  }

  private remove(operation: PendingOpen) {
    this.pendingByRequestId.delete(operation.request.requestId)
    const key = previewKey(operation.request.ownerKey, operation.request.previewId)
    if (this.pendingRequestByPreview.get(key) === operation.request.requestId) {
      this.pendingRequestByPreview.delete(key)
    }
    clearTimeout(operation.timeout)
    operation.removeAbort()
  }

  private sendCancellation(operation: PendingOpen) {
    if (operation.sender.isDestroyed()) return
    const cancellation: BrowserPreviewOpenRequestCancellation = {
      requestId: operation.request.requestId,
      generation: operation.request.generation,
      ownerKey: operation.request.ownerKey,
      previewId: operation.request.previewId,
    }
    try {
      operation.sender.send('browser-preview:cancel-open-request', cancellation)
    } catch {
      // Renderer teardown also tears down every native view through the owner lifecycle.
    }
  }
}

export const browserPreviewOwnerRegistry = new BrowserPreviewOwnerRegistry()
