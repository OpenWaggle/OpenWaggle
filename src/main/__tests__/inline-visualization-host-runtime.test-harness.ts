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
  supportsLongTaskAccounting = true,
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
  let performanceNow = 0
  const performanceObserverCallbacks: ((list: {
    getEntries: () => { duration: number }[]
  }) => void)[] = []
  const animationFrameCallbacks: (() => void)[] = []
  const mutationObserverCallbacks: (() => void)[] = []
  const mutationObserverOptions: unknown[] = []
  const resizeObserverCallbacks: (() => void)[] = []
  class RuntimePerformanceObserver {
    static supportedEntryTypes = ['longtask']

    constructor(callback: (list: { getEntries: () => { duration: number }[] }) => void) {
      append(performanceObserverCallbacks, callback)
    }

    observe() {}
  }
  class RuntimePerformanceEntry {
    readonly #duration: number

    constructor(duration: number) {
      this.#duration = duration
    }

    get duration() {
      return this.#duration
    }
  }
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
  class RuntimePerformanceObserverEntryList {
    readonly #entries: RuntimePerformanceEntry[]

    constructor(entries: RuntimePerformanceEntry[]) {
      this.#entries = entries
    }

    getEntries() {
      return this.#entries
    }
  }
  const scriptLoadListeners: (() => void)[] = []
  const appendedScripts: { src?: string; async?: boolean }[] = []
  const restoredStateMetadata = { content: restoredStateContent, remove: vi.fn<() => void>() }
  const document = {
    documentElement,
    head: {
      append: (script: { src?: string; async?: boolean }) => append(appendedScripts, script),
    },
    body: {
      children: [],
      getBoundingClientRect: () => ({ bottom: 0, top: 0 }),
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
    Element: class Element {},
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
    ...(supportsLongTaskAccounting ? { PerformanceObserver: RuntimePerformanceObserver } : {}),
    PerformanceEntry: RuntimePerformanceEntry,
    PerformanceObserverEntryList: RuntimePerformanceObserverEntryList,
    performance: { now: () => performanceNow },
  })
  const runtimeWindow: RuntimeWindow = frame
  // What a fragment patching the frame's performance classes would patch.
  const performancePrototypes: { readonly entry: object; readonly entryList: object } = {
    entry: RuntimePerformanceEntry.prototype,
    entryList: RuntimePerformanceObserverEntryList.prototype,
  }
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
    advanceRuntimeTime: (milliseconds: number) => {
      performanceNow += milliseconds
    },
    appendedScripts,
    documentElement,
    dispatchWindowEvent: (type: string, event: RuntimeEvent = {}) => {
      for (const listener of listeners.get(type) ?? []) listener(event)
    },
    dispatchHostMessage,
    dispatchSyntheticHostMessage: (data: unknown) => dispatchHostMessage(data, false),
    dispatchLongTasks: (...durations: number[]) => {
      for (const callback of performanceObserverCallbacks) {
        callback(
          new RuntimePerformanceObserverEntryList(
            durations.map((duration) => new RuntimePerformanceEntry(duration)),
          ),
        )
      }
    },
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
    performancePrototypes,
    restoredStateMetadata,
    postedMessages,
    rootStyleValues,
    runtimeWindow,
  }
}
