/**
 * Replaces properties for the length of `run`, as fragment code that patches the frame's
 * intrinsics would, and restores them before returning. The runtime shares the frame's realm, so
 * the patches are real ones: `run` must stay synchronous and use no patched method itself.
 */
export function withPatchedProperties(
  patches: readonly (readonly [target: object, key: PropertyKey, value: unknown])[],
  run: () => void,
) {
  const originals = patches.map(
    ([target, key]) => [target, key, Object.getOwnPropertyDescriptor(target, key)] as const,
  )
  try {
    for (const [target, key, value] of patches) {
      Object.defineProperty(target, key, { configurable: true, writable: true, value })
    }
    run()
  } finally {
    for (const [target, key, descriptor] of originals.toReversed()) {
      if (descriptor) Object.defineProperty(target, key, descriptor)
      else Reflect.deleteProperty(target, key)
    }
  }
}
