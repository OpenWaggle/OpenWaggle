import { findNativeGetter, type InlineVisualizationFrame, type PostToHost } from './frame'
import { arrayMethods, ownProperty } from './intrinsics'

const RESOURCE_BUDGET_WINDOW_MS = 5000
const MAX_LONG_TASK_BUDGET_MS = 1000

interface LongTaskSample {
  readonly recordedAt: number
  readonly duration: number
}

type EntryListReader = (this: unknown) => readonly unknown[]

function isEntryListReader(value: unknown): value is EntryListReader {
  return typeof value === 'function'
}

/**
 * Reports `resource-limit` once when long tasks block the frame for more than a second within a
 * rolling five seconds, or at once when the frame cannot measure long tasks. Every intrinsic it
 * uses is captured at start, so fragment code that patches them cannot hide its own long tasks.
 */
export function watchResourceBudget(frame: InlineVisualizationFrame, post: PostToHost) {
  const samples: LongTaskSample[] = []
  const { push: arrayPush, shift: arrayShift } = arrayMethods()
  const numberIsFinite = Number.isFinite
  const apply = Reflect.apply
  const entryList = frame.PerformanceObserverEntryList
  const getEntries = entryList ? ownProperty(entryList.prototype, 'getEntries').value : undefined
  const durationGetter = frame.PerformanceEntry
    ? findNativeGetter(frame.PerformanceEntry.prototype, 'duration')
    : null
  let reported = false
  const reportResourceLimit = () => {
    if (reported) return
    reported = true
    post('openwaggle:inline-visualization:resource-limit')
  }
  const Observer = frame.PerformanceObserver
  const performance = frame.performance
  if (
    !Observer?.supportedEntryTypes?.includes('longtask') ||
    !isEntryListReader(getEntries) ||
    !durationGetter ||
    typeof performance?.now !== 'function'
  ) {
    reportResourceLimit()
    return
  }
  try {
    const monotonicNow = performance.now.bind(performance)
    const observer = new Observer((list) => {
      const now = monotonicNow()
      const entries = apply(getEntries, list, [])
      // Indexed rather than for-of: a fragment may have patched the array iterator.
      let index = 0
      while (index < entries.length) {
        const duration = apply(durationGetter, entries[index], [])
        if (typeof duration === 'number' && numberIsFinite(duration) && duration > 0) {
          apply(arrayPush, samples, [{ recordedAt: now, duration }])
        }
        index += 1
      }
      const cutoff = now - RESOURCE_BUDGET_WINDOW_MS
      while ((samples[0]?.recordedAt ?? cutoff) < cutoff) apply(arrayShift, samples, [])
      let blockedTime = 0
      index = 0
      while (index < samples.length) {
        blockedTime += samples[index]?.duration ?? 0
        index += 1
      }
      if (blockedTime > MAX_LONG_TASK_BUDGET_MS) reportResourceLimit()
    })
    observer.observe({ type: 'longtask', buffered: true })
  } catch {
    reportResourceLimit()
  }
}
