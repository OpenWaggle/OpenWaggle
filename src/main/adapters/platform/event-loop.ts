/**
 * The runtime's next-macrotask scheduler (ADR 0089). The event-loop slicer gives sockets and
 * timers a turn between synchronous SQLite statements (#357); it must reach the event loop even
 * while a test fakes the timers, which replace the global `setImmediate` (Effect's own scheduler
 * uses that global). So the runtime's functions are taken when this module loads, before any test
 * installs fake timers, and nothing is imported: Node and Bun both provide them.
 */
const runtimeSetImmediate = globalThis.setImmediate
const runtimeClearImmediate = globalThis.clearImmediate

/** Runs `callback` after pending I/O callbacks; returns a function that cancels it. */
export function nextMacrotask(callback: () => void) {
  const handle = runtimeSetImmediate(callback)
  return () => runtimeClearImmediate(handle)
}
