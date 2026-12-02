import type { InlineVisualizationFrame } from './frame'
import { eventTargetMethods } from './intrinsics'

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'

type ChangeHandler = (this: unknown, event: Event) => unknown

function isChangeHandler(value: unknown): value is ChangeHandler {
  return typeof value === 'function'
}

function changeEvent(frame: InlineVisualizationFrame, matches: boolean, media: string) {
  if (typeof frame.MediaQueryListEvent === 'function') {
    return new frame.MediaQueryListEvent('change', { matches, media })
  }
  const event = new frame.Event('change')
  Object.defineProperties(event, {
    matches: { configurable: false, enumerable: true, value: matches },
    media: { configurable: false, enumerable: true, value: media },
  })
  return event
}

/**
 * Answers `matchMedia('(prefers-reduced-motion: reduce)')` with a query that also matches when the
 * host asks for reduced motion, and tells its listeners when either changes. Other queries go to
 * the frame's own `matchMedia`. Returns the setter for the host's preference.
 */
export function bridgeReducedMotion(frame: InlineVisualizationFrame) {
  const nativeMatchMedia = frame.matchMedia.bind(frame)
  const nativeQuery = nativeMatchMedia(REDUCED_MOTION_QUERY)
  let hostReducedMotion = frame.document.documentElement.dataset.motion === 'reduced'
  let onChange: ChangeHandler | null = null
  let lastMatch = hostReducedMotion || nativeQuery.matches
  const media = nativeQuery.media || REDUCED_MOTION_QUERY
  const apply = Reflect.apply
  const { addEventListener, removeEventListener, dispatchEvent } = eventTargetMethods(
    frame.EventTarget.prototype,
  )
  const query = new frame.EventTarget()
  const dispatch = (event: Event) => {
    const accepted = apply(dispatchEvent, query, [event])
    if (event.type === 'change' && onChange) onChange.call(query, event)
    return accepted
  }
  Object.defineProperties(query, {
    matches: { enumerable: true, get: () => hostReducedMotion || nativeQuery.matches },
    media: { enumerable: true, get: () => media },
    onchange: {
      enumerable: true,
      get: () => onChange,
      set: (listener: unknown) => {
        onChange = isChangeHandler(listener) ? listener : null
      },
    },
    addEventListener: {
      value: (...listenerArguments: Parameters<EventTarget['addEventListener']>) =>
        apply(addEventListener, query, listenerArguments),
    },
    removeEventListener: {
      value: (...listenerArguments: Parameters<EventTarget['removeEventListener']>) =>
        apply(removeEventListener, query, listenerArguments),
    },
    addListener: {
      value: (listener: EventListenerOrEventListenerObject | null) =>
        apply(addEventListener, query, ['change', listener]),
    },
    removeListener: {
      value: (listener: EventListenerOrEventListenerObject | null) =>
        apply(removeEventListener, query, ['change', listener]),
    },
    dispatchEvent: { value: dispatch },
  })
  const notifyListeners = () => {
    const matches = hostReducedMotion || nativeQuery.matches
    if (matches === lastMatch) return
    lastMatch = matches
    dispatch(changeEvent(frame, matches, media))
  }
  // Optional: an older or stand-in query list has no addEventListener.
  const nativeAddEventListener: unknown = Reflect.get(nativeQuery, 'addEventListener')
  if (typeof nativeAddEventListener === 'function') {
    nativeQuery.addEventListener('change', notifyListeners)
  }
  Object.defineProperty(frame, 'matchMedia', {
    configurable: false,
    enumerable: true,
    writable: false,
    value: (requested: unknown) =>
      String(requested).replace(/\s+/g, ' ').trim().toLowerCase() === REDUCED_MOTION_QUERY
        ? query
        : nativeMatchMedia(String(requested)),
  })
  return (reduced: boolean) => {
    hostReducedMotion = reduced
    notifyListeners()
  }
}
