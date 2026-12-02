import type { InlineVisualizationFrame, LucideGlobal } from './frame'
import { arrayMethods } from './intrinsics'

const MAX_DEFERRED_LUCIDE_CALLS = 16

/** The real runtime, or anything a fragment assigned to `window.lucide`. */
function isLucideGlobal(value: unknown): value is LucideGlobal {
  return (
    (typeof value === 'object' || typeof value === 'function') &&
    value !== null &&
    'createIcons' in value &&
    typeof value.createIcons === 'function'
  )
}

/**
 * Lucide loads asynchronously so it never blocks first render, but fragments call the global
 * `lucide.createIcons(...)` from their first synchronous render. Without a placeholder that call
 * threw a ReferenceError, which the error listener reports as a crash and the host replaces the
 * whole visualization with "could not be loaded". The placeholder records the latest requested
 * options and the real runtime applies them once it and the fragment are both ready.
 *
 * Starts loading Lucide from `lucideRuntimeUrl` and returns what to call once the fragment is
 * parsed.
 */
export function installLucidePlaceholder(
  frame: InlineVisualizationFrame,
  lucideRuntimeUrl: string | null,
) {
  let fragmentReady = false
  let lucideReady = false
  // Captured before fragment code runs, so a fragment that patches Array.prototype cannot observe
  // or disrupt the deferred queue.
  const apply = Reflect.apply
  const { push: arrayPush, shift: arrayShift, splice: arraySplice } = arrayMethods()
  const deferredCalls: unknown[] = []
  const placeholder: LucideGlobal = Object.freeze({
    createIcons(options?: unknown) {
      const runtime = frame.lucide
      if (lucideReady && runtime !== placeholder && isLucideGlobal(runtime)) {
        return runtime.createIcons(options)
      }
      if (deferredCalls.length >= MAX_DEFERRED_LUCIDE_CALLS) apply(arrayShift, deferredCalls, [])
      apply(arrayPush, deferredCalls, [options])
      return undefined
    },
  })
  frame.lucide = placeholder
  const initialize = () => {
    if (!fragmentReady || !lucideReady) return
    const runtime = frame.lucide
    if (runtime === placeholder || !isLucideGlobal(runtime)) return
    const deferred = apply(arraySplice, deferredCalls, [0])
    // Indexed rather than for-of: a fragment may have patched the array iterator.
    let index = 0
    while (index < deferred.length) {
      try {
        runtime.createIcons(deferred[index])
      } catch {
        // A malformed deferred request must not prevent the static icon pass below.
      }
      index += 1
    }
    runtime.createIcons()
  }
  if (lucideRuntimeUrl !== null) {
    const script = frame.document.createElement('script')
    script.async = true
    script.src = lucideRuntimeUrl
    script.addEventListener(
      'load',
      () => {
        lucideReady = true
        initialize()
      },
      { once: true },
    )
    frame.document.head.append(script)
  }
  return {
    fragmentParsed: () => {
      fragmentReady = true
      initialize()
    },
  }
}
