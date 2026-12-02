import {
  MAX_INLINE_VISUALIZATION_STATE_BYTES,
  MAX_INLINE_VISUALIZATION_STATE_DEPTH,
  MAX_INLINE_VISUALIZATION_STATE_NODES,
} from '@shared/constants/inline-visualization'
import type { InlineVisualizationFrame, PostToHost } from './frame'
import { stringMethods } from './intrinsics'

const MAX_ONE_BYTE_CODE_UNIT = 0x7f
const MAX_TWO_BYTE_CODE_UNIT = 0x7ff
const HIGH_SURROGATE_START = 0xd800
const HIGH_SURROGATE_END = 0xdbff
const LOW_SURROGATE_START = 0xdc00
const LOW_SURROGATE_END = 0xdfff
const TWO_BYTES = 2
const THREE_BYTES = 3
const FOUR_BYTES = 4

/**
 * The intrinsics the state API uses, captured before fragment code runs, so a fragment that patches
 * `JSON`, `Object`, `Array` or `String` cannot make the runtime accept or report a state the host
 * would refuse.
 */
function captureIntrinsics() {
  return {
    apply: Reflect.apply,
    get: Reflect.get,
    jsonStringify: JSON.stringify,
    jsonParse: JSON.parse,
    ...stringMethods(),
    isArray: Array.isArray,
    keys: Object.keys,
    getPrototypeOf: Object.getPrototypeOf,
    objectPrototype: Object.prototype,
    isFinite: Number.isFinite,
  }
}

type Intrinsics = ReturnType<typeof captureIntrinsics>

/** The UTF-8 bytes of the code unit `code`, or of the surrogate pair it starts with `next`. */
function codeUnitBytes(code: number, next: number) {
  if (code <= MAX_ONE_BYTE_CODE_UNIT) return 1
  if (code <= MAX_TWO_BYTE_CODE_UNIT) return TWO_BYTES
  const pair =
    code >= HIGH_SURROGATE_START &&
    code <= HIGH_SURROGATE_END &&
    next >= LOW_SURROGATE_START &&
    next <= LOW_SURROGATE_END
  return pair ? FOUR_BYTES : THREE_BYTES
}

/** The UTF-8 length of `value`, counted only until it passes the state limit. */
function utf8ByteLength(intrinsics: Intrinsics, value: string) {
  const codeUnit = (index: number) =>
    index < value.length ? intrinsics.apply(intrinsics.charCodeAt, value, [index]) : 0
  let bytes = 0
  let index = 0
  while (index < value.length) {
    const unitBytes = codeUnitBytes(codeUnit(index), codeUnit(index + 1))
    bytes += unitBytes
    // A surrogate pair is two code units.
    index += unitBytes === FOUR_BYTES ? TWO_BYTES : 1
    if (bytes > MAX_INLINE_VISUALIZATION_STATE_BYTES) return bytes
  }
  return bytes
}

interface JsonWalk {
  nodes: number
}

function areJsonElements(
  intrinsics: Intrinsics,
  value: readonly unknown[],
  walk: JsonWalk,
  depth: number,
) {
  // Indexed rather than for-of: a fragment may have patched the array iterator.
  let index = 0
  while (index < value.length) {
    if (!isJsonValue(intrinsics, value[index], walk, depth + 1)) return false
    index += 1
  }
  return true
}

function areJsonProperties(intrinsics: Intrinsics, value: object, walk: JsonWalk, depth: number) {
  const prototype: unknown = intrinsics.getPrototypeOf(value)
  if (prototype !== intrinsics.objectPrototype && prototype !== null) return false
  const keys: readonly string[] = intrinsics.apply(intrinsics.keys, Object, [value])
  let index = 0
  while (index < keys.length) {
    const key = keys[index]
    if (key === undefined) return false
    if (!isJsonValue(intrinsics, intrinsics.get(value, key), walk, depth + 1)) return false
    index += 1
  }
  return true
}

/**
 * Whether `value` is plain JSON within the node and depth limits the host keeps: the host drops a
 * wider or deeper state, so the frame must refuse it rather than report success. `walk.nodes`
 * counts every visit, a shared reference once per path to it, so the node limit bounds the whole
 * walk: a 20-deep diamond of shared references stops after 2,000 visits, not 2^20. A cycle passes
 * the depth limit, so it is refused too. (The seen set this replaces forgot each value once its
 * subtree was walked, so it only ever caught cycles.)
 */
function isJsonValue(
  intrinsics: Intrinsics,
  value: unknown,
  walk: JsonWalk,
  depth: number,
): boolean {
  walk.nodes += 1
  if (
    walk.nodes > MAX_INLINE_VISUALIZATION_STATE_NODES ||
    depth > MAX_INLINE_VISUALIZATION_STATE_DEPTH
  ) {
    return false
  }
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true
  if (typeof value === 'number') return intrinsics.isFinite(value)
  if (typeof value !== 'object') return false
  return intrinsics.isArray(value)
    ? areJsonElements(intrinsics, value, walk, depth)
    : areJsonProperties(intrinsics, value, walk, depth)
}

function isBoundedJson(intrinsics: Intrinsics, value: unknown) {
  return isJsonValue(intrinsics, value, { nodes: 0 }, 0)
}

/** The state the host restored for a reloaded frame, from its metadata, which is then removed. */
function restoredStateJson(frame: InlineVisualizationFrame, intrinsics: Intrinsics) {
  const metadata = frame.document.querySelector<HTMLMetaElement>(
    'meta[name="openwaggle-visualization-state"]',
  )
  if (!metadata) return null
  let restored: string | null = null
  try {
    const parsed: unknown = intrinsics.apply(intrinsics.jsonParse, JSON, [metadata.content])
    if (
      isBoundedJson(intrinsics, parsed) &&
      utf8ByteLength(intrinsics, metadata.content) <= MAX_INLINE_VISUALIZATION_STATE_BYTES
    ) {
      restored = intrinsics.apply(intrinsics.jsonStringify, JSON, [parsed])
    }
  } catch {
    restored = null
  }
  metadata.remove()
  return restored
}

/**
 * `window.openai`'s state API: `setVisualizationState` reports a bounded JSON state to the host
 * once per microtask, and `visualizationState` reads a fresh copy of the latest one, seeded from
 * the host when this frame reloads a visualization the user already changed.
 */
export function visualizationStateApi(frame: InlineVisualizationFrame, post: PostToHost) {
  const intrinsics = captureIntrinsics()
  const { apply } = intrinsics
  const enqueueMicrotask = frame.queueMicrotask
  let pending: unknown
  let scheduled = false
  let currentJson = restoredStateJson(frame, intrinsics)
  const flush = () => {
    if (!scheduled) return
    scheduled = false
    const latest = pending
    pending = undefined
    post('openwaggle:inline-visualization:state', { state: latest })
  }
  const read = () => {
    if (currentJson === null) return null
    try {
      const state: unknown = apply(intrinsics.jsonParse, JSON, [currentJson])
      return state
    } catch {
      return null
    }
  }
  const set = (state: unknown) => {
    let serialized: unknown
    let snapshot: unknown
    try {
      if (!isBoundedJson(intrinsics, state)) return false
      serialized = apply(intrinsics.jsonStringify, JSON, [state])
      if (
        typeof serialized !== 'string' ||
        utf8ByteLength(intrinsics, serialized) > MAX_INLINE_VISUALIZATION_STATE_BYTES
      ) {
        return false
      }
      snapshot = apply(intrinsics.jsonParse, JSON, [serialized])
    } catch {
      return false
    }
    pending = snapshot
    currentJson = snapshot === null ? null : serialized
    if (scheduled) return true
    scheduled = true
    enqueueMicrotask(flush)
    return true
  }
  return { flush, read, set }
}
