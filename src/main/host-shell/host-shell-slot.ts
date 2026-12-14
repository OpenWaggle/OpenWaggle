/**
 * The Host shell (ADR 0084): what Session Host code needs from the process it runs in, bound once
 * at a composition root. The desktop app binds its Electron adapters at the start of `index.ts`
 * (`desktop-shell/host-shell-electron.ts`), so the window, the CLI and an Electron-run Host keep
 * Electron's answers; the standalone Host binds Node adapters in `host-main.ts`, so its import graph
 * never reaches `electron`. Host code imports these slots, never `src/main/desktop-shell/*`.
 *
 * A binding belongs to the process, not to one copy of this module: it is kept under a
 * `Symbol.for` key on `globalThis`, so a module that holds its own copy of a slot (a lazy module
 * file beside the main bundle, or a test that resets its module graph) reads the same adapter.
 */

/** A Host shell slot was read before its composition root bound it. */
export class HostShellUnboundError extends Error {
  override readonly name = 'HostShellUnboundError'
  readonly slot: string
  constructor(slot: string) {
    super(
      `The Host shell's ${slot} was read before it was bound; bind it at the composition root first.`,
    )
    this.slot = slot
  }
}

export interface HostShellSlot<Shape> {
  /** Binds the adapter this process uses; a later bind replaces it (tests rebind per case). */
  readonly bind: (adapter: Shape) => void
  /** The bound adapter; throws `HostShellUnboundError` until one is bound. */
  readonly current: () => Shape
}

const BINDINGS_KEY = Symbol.for('openwaggle.host-shell.bindings')

function isBindings(value: unknown): value is Map<string, unknown> {
  return value instanceof Map
}

function processBindings() {
  const existing: unknown = Reflect.get(globalThis, BINDINGS_KEY)
  if (isBindings(existing)) return existing
  const bindings = new Map<string, unknown>()
  Reflect.set(globalThis, BINDINGS_KEY, bindings)
  return bindings
}

export function hostShellSlot<Shape>(slot: string, isShape: (value: unknown) => value is Shape) {
  const handle: HostShellSlot<Shape> = {
    bind: (adapter) => {
      processBindings().set(slot, adapter)
    },
    current: () => {
      const bound = processBindings().get(slot)
      if (bound === undefined || !isShape(bound)) throw new HostShellUnboundError(slot)
      return bound
    },
  }
  return handle
}

/** A slot guard for an adapter object that has `members` as functions. */
export function hasFunctions<Shape extends object>(...members: readonly (keyof Shape & string)[]) {
  return (value: unknown): value is Shape =>
    typeof value === 'object' &&
    value !== null &&
    members.every((member) => {
      const field: unknown = Reflect.get(value, member)
      return typeof field === 'function'
    })
}
