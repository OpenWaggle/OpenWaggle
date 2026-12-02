import { ownProperty } from './intrinsics'

/**
 * The browser surface the inline visualization host runtime uses: the frame's `window`, as far as
 * the runtime reads it. The frame passes its own `window` (host-runtime-entry.ts); tests pass a
 * stand-in. Members the runtime feature-detects are optional, because a frame may lack them.
 */

/** Lucide's global as fragments call it: `lucide.createIcons(options?)`. */
export interface LucideGlobal {
  readonly createIcons: (options?: unknown) => unknown
}

interface LongTaskObserverConstructor {
  new (callback: PerformanceObserverCallback): Pick<PerformanceObserver, 'observe'>
  readonly supportedEntryTypes?: readonly string[]
}

/** The frame's document. Its body is null until the parser reaches it. */
export type FrameDocument = Omit<Document, 'body'> & { readonly body: HTMLElement | null }

export interface InlineVisualizationFrame {
  readonly document: FrameDocument
  readonly navigator: Navigator
  readonly parent: Pick<Window, 'postMessage'>
  readonly crypto: Pick<Crypto, 'randomUUID'>
  readonly Event: typeof Event
  readonly EventTarget: typeof EventTarget
  readonly MediaQueryListEvent?: typeof MediaQueryListEvent
  readonly Element: typeof Element
  readonly HTMLAnchorElement: typeof HTMLAnchorElement
  readonly Node: typeof Node
  readonly PerformanceObserver?: LongTaskObserverConstructor
  readonly PerformanceObserverEntryList?: typeof PerformanceObserverEntryList
  readonly PerformanceEntry?: typeof PerformanceEntry
  readonly ResizeObserver?: typeof ResizeObserver
  readonly MutationObserver?: typeof MutationObserver
  readonly performance?: Pick<Performance, 'now'>
  readonly innerWidth: number
  readonly innerHeight: number
  /** The Lucide placeholder, then Lucide's own global; a fragment may assign anything. */
  lucide?: unknown
  readonly matchMedia: (query: string) => MediaQueryList
  readonly addEventListener: Window['addEventListener']
  readonly requestAnimationFrame: Window['requestAnimationFrame']
  readonly setTimeout: Window['setTimeout']
  readonly clearTimeout: Window['clearTimeout']
  readonly queueMicrotask: Window['queueMicrotask']
  readonly fetch: Window['fetch']
  readonly btoa: Window['btoa']
}

/** What the runtime posts to the host, beside its `type` and capability. */
export interface HostMessagePayload {
  readonly height?: number
  readonly reason?: string
  readonly message?: string
  readonly suggestedName?: string
  readonly mimeType?: string
  readonly base64Data?: string
  readonly url?: string
  readonly requestId?: string
  readonly prompt?: string
  readonly title?: string
  /** The latest visualization state: JSON the runtime checked, or null. */
  readonly state?: unknown
}

/** Posts one authenticated message to the host. */
export type PostToHost = (type: string, payload?: HostMessagePayload) => void

/** A getter function as found on a prototype chain, called through `Reflect.apply`. */
export type NativeGetter = (this: unknown) => unknown

function isNativeGetter(value: unknown): value is NativeGetter {
  return typeof value === 'function'
}

/**
 * The first getter for `property` on `value`'s prototype chain, read before fragment code runs, so
 * a fragment that shadows the property on the instance cannot change what the runtime reads.
 */
export function findNativeGetter(value: unknown, property: string) {
  let owner: unknown = value
  while (typeof owner === 'object' && owner !== null) {
    const getter = ownProperty(owner, property).get
    if (isNativeGetter(getter)) return getter
    owner = Object.getPrototypeOf(owner)
  }
  return null
}
