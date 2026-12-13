/**
 * Built-in methods the runtime captures at start, before fragment code runs, and calls later with
 * `Reflect.apply`, so a fragment that patches a prototype cannot observe or change what the
 * runtime does. Each is read through a property-typed view of its prototype: the read is the
 * capture, and the view says how the runtime calls it.
 */

interface ArrayMethods {
  readonly push: (this: unknown[], ...items: unknown[]) => number
  readonly shift: (this: unknown[]) => unknown
  readonly splice: (this: unknown[], start: number) => unknown[]
}

interface StringMethods {
  readonly charCodeAt: (this: string, index: number) => number
}

interface EventTargetMethods {
  readonly addEventListener: (
    this: EventTarget,
    ...listenerArguments: Parameters<EventTarget['addEventListener']>
  ) => void
  readonly removeEventListener: (
    this: EventTarget,
    ...listenerArguments: Parameters<EventTarget['removeEventListener']>
  ) => void
  readonly dispatchEvent: (this: EventTarget, event: Event) => boolean
}

interface PropertyDescriptorView {
  readonly get?: unknown
  readonly value?: unknown
}

export function arrayMethods() {
  const prototype: unknown[] = Array.prototype
  const methods: ArrayMethods = prototype
  const { push, shift, splice } = methods
  return { push, shift, splice }
}

export function stringMethods() {
  const methods: StringMethods = String.prototype
  const { charCodeAt } = methods
  return { charCodeAt }
}

export function eventTargetMethods(prototype: EventTarget) {
  const methods: EventTargetMethods = prototype
  const { addEventListener, removeEventListener, dispatchEvent } = methods
  return { addEventListener, removeEventListener, dispatchEvent }
}

/** `owner`'s own `property`: its getter, or its value. */
export function ownProperty(owner: object, property: string) {
  const descriptor: PropertyDescriptorView | undefined = Object.getOwnPropertyDescriptor(
    owner,
    property,
  )
  return { get: descriptor?.get, value: descriptor?.value }
}
