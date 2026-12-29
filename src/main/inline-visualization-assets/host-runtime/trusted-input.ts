import { findNativeGetter, type InlineVisualizationFrame } from './frame'

const INTERACTION_EVENTS = ['pointerdown', 'keydown', 'click', 'touchstart']

/**
 * Whether the frame has transient user activation, read through the native `isActive` getter found
 * at start, so fragment code that shadows `navigator.userActivation` cannot claim one.
 */
export function trustedUserActivationReader(frame: InlineVisualizationFrame) {
  const activation: unknown = frame.navigator.userActivation
  const apply = Reflect.apply
  const getter = findNativeGetter(activation, 'isActive')
  if (!getter) return () => false
  return () => {
    try {
      return apply(getter, activation, []) === true
    } catch {
      return false
    }
  }
}

/**
 * Whether the frame is dispatching a trusted click right now: `window.event`, `isTrusted` and
 * `type` are read through native getters found at start, so a synthetic or replayed event, or a
 * fragment that shadows them, cannot authorize a follow-up.
 */
export function currentTrustedClickReader(frame: InlineVisualizationFrame) {
  const apply = Reflect.apply
  const currentEventGetter = findNativeGetter(frame, 'event')
  let trustedGetter = null
  let typeGetter = null
  try {
    const probe = new frame.Event('openwaggle-visualization-probe')
    trustedGetter = findNativeGetter(probe, 'isTrusted')
    typeGetter = findNativeGetter(probe, 'type')
  } catch {
    // Missing native event primitives fail closed below.
  }
  if (!currentEventGetter || !trustedGetter || !typeGetter) return () => false
  return () => {
    try {
      const event: unknown = apply(currentEventGetter, frame, [])
      if (!event || apply(trustedGetter, event, []) !== true) return false
      return apply(typeGetter, event, []) === 'click'
    } catch {
      return false
    }
  }
}

/**
 * Whether the person has used the fragment yet: a trusted pointer, key, click or touch event. It
 * marks an error as happening during `interaction` rather than `load`.
 */
export function trustedInteractionReader(frame: InlineVisualizationFrame) {
  let interacted = false
  for (const type of INTERACTION_EVENTS) {
    frame.addEventListener(
      type,
      (event) => {
        if (event.isTrusted) interacted = true
      },
      true,
    )
  }
  return () => interacted
}
