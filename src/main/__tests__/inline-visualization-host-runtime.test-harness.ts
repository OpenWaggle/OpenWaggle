import { fromPartial } from '@total-typescript/shoehorn'
import { vi } from 'vitest'
import type { InlineVisualizationFrame } from '../inline-visualization-assets/host-runtime/frame'
import { startInlineVisualizationHostRuntime } from '../inline-visualization-assets/host-runtime/host-runtime'

export interface RuntimeWindow {
  readonly matchMedia?: (query: string) => {
    readonly matches: boolean
    onchange: ((event: { readonly matches: boolean }) => void) | null
    addEventListener: (
      type: string,
      listener:
        | ((event: { readonly matches: boolean }) => void)
        | { handleEvent: (event: { readonly matches: boolean }) => void },
      options?: boolean | AddEventListenerOptions,
    ) => void
  }
  readonly openai?: {
    readonly sendFollowUpMessage: (message: string) => Promise<boolean>
    readonly setVisualizationState: (state: unknown) => boolean
    readonly visualizationState: unknown
  }
  lucide?: { readonly createIcons: (options?: unknown) => unknown }
}

interface RuntimeEvent {
  readonly source?: unknown
  readonly data?: unknown
  readonly isTrusted?: boolean
  readonly type?: string
  readonly key?: string
  readonly target?: unknown
  readonly message?: unknown
  readonly lineno?: number
  readonly colno?: number
  readonly error?: unknown
  readonly reason?: unknown
  readonly blockedURI?: string
  readonly effectiveDirective?: string
  readonly violatedDirective?: string
}

/** An element as the frame sees one, for resource `error` events: its tag and attributes. */
export class RuntimeElement {
  readonly localName: string
  readonly #attributes: Readonly<Record<string, string>>

  constructor(localName: string, attributes: Readonly<Record<string, string>> = {}) {
    this.localName = localName
    this.#attributes = attributes
  }

  getAttribute(name: string) {
    return this.#attributes[name] ?? null
  }
}

/** The Lucide URL the frame document hands the runtime. */
export const LUCIDE_RUNTIME_URL = 'openwaggle-visualization://assets/lucide-0123456789abcdef.js'

/** Appends without `Array.prototype.push`, which a test may have patched as a fragment would. */
function append<T>(list: T[], value: T) {
  list[list.length] = value
}

/** Takes every entry without `Array.prototype.splice`, which a test may have patched. */
function takeAll<T>(list: T[]) {
  const taken = list.slice()
  list.length = 0
  return taken
}

export function runtimeHarness(
  nativeActivationIsActive = false,
  initialReducedMotion = false,
  restoredStateContent: string | null = null,
) {
  const postedMessages: unknown[] = []
  const rootStyleValues = new Map<string, string>()
  const rootDataset: Record<string, string> = initialReducedMotion ? { motion: 'reduced' } : {}
  const documentElement = {
    dataset: rootDataset,
    style: {
      colorScheme: '',
      setProperty: (name: string, value: string) => rootStyleValues.set(name, value),
    },
  }
  const listeners = new Map<string, ((event: RuntimeEvent) => void)[]>()
  const documentListeners = new Map<string, ((event: { isTrusted?: boolean }) => void)[]>()
  const parent = { postMessage: (message: unknown) => append(postedMessages, message) }
  const nativeEventTrust = new WeakMap<object, boolean>()
  let currentDocumentEvent: NativeDocumentEvent | null = null
  /*
   * The runtime reads trust through the `isTrusted` getter it finds on a probe event. A subclass of
   * the realm's `Event` cannot fake trust where `isTrusted` is unforgeable, an own
   * non-configurable property of each instance (as on Bun and in browsers), so the harness's
   * events are their own class and `NativeEventTarget` hands real events to the real listeners.
   */
  class NativeDocumentEvent {
    readonly #type: string

    constructor(eventType: string, trusted = false) {
      this.#type = eventType
      nativeEventTrust.set(this, trusted)
    }

    get type() {
      return this.#type
    }

    get isTrusted() {
      return nativeEventTrust.get(this) ?? false
    }
  }
  class NativeEventTarget extends EventTarget {
    override dispatchEvent(event: Event | NativeDocumentEvent) {
      if (!(event instanceof NativeDocumentEvent)) return super.dispatchEvent(event)
      const nativeEvent = new Event(event.type)
      Object.defineProperties(nativeEvent, Object.getOwnPropertyDescriptors(event))
      return super.dispatchEvent(nativeEvent)
    }
  }
  class NativeRuntimeWindow {
    declare readonly openai?: NonNullable<RuntimeWindow['openai']>
    declare lucide?: NonNullable<RuntimeWindow['lucide']>

    matchMedia(query: string) {
      return {
        addEventListener: vi.fn(),
        matches: false,
        media: query,
        onchange: null,
      }
    }

    get event() {
      return currentDocumentEvent
    }
  }
  class NativeUserActivation {
    get isActive() {
      return nativeActivationIsActive
    }
  }
  const navigator: { userActivation: { readonly isActive: boolean } } = {
    userActivation: new NativeUserActivation(),
  }
  const animationFrameCallbacks: (() => void)[] = []
  const mutationObserverCallbacks: (() => void)[] = []
  const mutationObserverOptions: unknown[] = []
  const resizeObserverCallbacks: (() => void)[] = []
  class RuntimeMutationObserver {
    constructor(callback: () => void) {
      append(mutationObserverCallbacks, callback)
    }

    observe(_target: unknown, options: unknown) {
      append(mutationObserverOptions, options)
    }
  }
  class RuntimeResizeObserver {
    constructor(callback: () => void) {
      append(resizeObserverCallbacks, callback)
    }

    observe() {}
  }
  const scriptLoadListeners: (() => void)[] = []
  const appendedScripts: { src?: string; async?: boolean }[] = []
  let bodyBottom = 0
  const restoredStateMetadata = { content: restoredStateContent, remove: vi.fn<() => void>() }
  const document = {
    documentElement,
    head: {
      append: (script: { src?: string; async?: boolean }) => append(appendedScripts, script),
    },
    body: {
      children: [],
      getBoundingClientRect: () => ({ bottom: bodyBottom, top: 0 }),
    },
    addEventListener: (type: string, listener: (event: { isTrusted?: boolean }) => void) => {
      documentListeners.set(type, [...(documentListeners.get(type) ?? []), listener])
    },
    createElement: (tagName: string) => ({
      addEventListener: (type: string, listener: () => void) => {
        if (tagName === 'script' && type === 'load') append(scriptLoadListeners, listener)
      },
    }),
    getElementById: () => null,
    querySelector: (selector: string) =>
      restoredStateContent !== null && selector === 'meta[name="openwaggle-visualization-state"]'
        ? restoredStateMetadata
        : null,
    querySelectorAll: () => [],
  }
  const frame = Object.assign(new NativeRuntimeWindow(), {
    crypto: { randomUUID: vi.fn(() => 'trusted-capability-1234567890') },
    parent,
    document,
    navigator,
    Event: NativeDocumentEvent,
    EventTarget: NativeEventTarget,
    Element: RuntimeElement,
    HTMLAnchorElement: class HTMLAnchorElement {},
    addEventListener: (type: string, listener: (event: RuntimeEvent) => void) => {
      listeners.set(type, [...(listeners.get(type) ?? []), listener])
    },
    setTimeout,
    clearTimeout,
    queueMicrotask,
    requestAnimationFrame: (callback: () => void) => {
      append(animationFrameCallbacks, callback)
      return animationFrameCallbacks.length
    },
    MutationObserver: RuntimeMutationObserver,
    ResizeObserver: RuntimeResizeObserver,
  })
  const runtimeWindow: RuntimeWindow = frame
  startInlineVisualizationHostRuntime(fromPartial<InlineVisualizationFrame>(frame), {
    lucideRuntimeUrl: LUCIDE_RUNTIME_URL,
  })
  const dispatchHostMessage = (data: unknown, isTrusted = true) => {
    for (const listener of listeners.get('message') ?? []) {
      listener({ source: parent, data, isTrusted })
    }
  }
  const dispatchDocumentEvent = (event: NativeDocumentEvent, fragmentHandler: () => void) => {
    currentDocumentEvent = event
    try {
      for (const listener of documentListeners.get(event.type) ?? []) listener(event)
      fragmentHandler()
    } finally {
      currentDocumentEvent = null
    }
  }
  const dispatchTrustedDocumentEventAfterMicrotask = async (
    type: string,
    fragmentHandler: () => void,
  ) => {
    const event = new NativeDocumentEvent(type, true)
    currentDocumentEvent = event
    for (const listener of documentListeners.get(type) ?? []) listener(event)
    currentDocumentEvent = null
    await Promise.resolve()
    dispatchDocumentEvent(event, fragmentHandler)
  }
  return {
    appendedScripts,
    documentElement,
    dispatchWindowEvent: (type: string, event: RuntimeEvent = {}) => {
      for (const listener of listeners.get(type) ?? []) listener(event)
    },
    dispatchHostMessage,
    dispatchSyntheticHostMessage: (data: unknown) => dispatchHostMessage(data, false),
    /** Where the fragment's content ends, as the size reporter measures it. */
    setContentHeight: (height: number) => {
      bodyBottom = height
    },
    /** The `RuntimeElement` class the frame's `Element` resolves to. */
    Element: RuntimeElement,
    dispatchMutations: () => {
      for (const callback of mutationObserverCallbacks) callback()
    },
    dispatchResize: () => {
      for (const callback of resizeObserverCallbacks) callback()
    },
    dispatchSyntheticDocumentEvent: (type: string, fragmentHandler: () => void) =>
      dispatchDocumentEvent(new NativeDocumentEvent(type, false), fragmentHandler),
    dispatchTrustedDocumentEvent: (type: string, fragmentHandler: () => void) =>
      dispatchDocumentEvent(new NativeDocumentEvent(type, true), fragmentHandler),
    dispatchTrustedDocumentEventAfterMicrotask,
    flushAnimationFrames: () => {
      for (const callback of takeAll(animationFrameCallbacks)) callback()
    },
    loadScripts: () => {
      for (const listener of takeAll(scriptLoadListeners)) listener()
    },
    navigator,
    mutationObserverOptions,
    restoredStateMetadata,
    postedMessages,
    rootStyleValues,
    runtimeWindow,
  }
}
