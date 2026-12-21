/**
 * What the standalone build's `openwaggle` runs (ADR 0095): the foreground Host a service manager
 * starts with `openwaggle host run`, or a command. Kept free of runtime imports: the boot entry
 * reads it before the bundle it chooses loads.
 */
export type NodeEntryInvocation =
  | { readonly kind: 'host-run' }
  | { readonly kind: 'command'; readonly argv: readonly string[] }

/**
 * The switch that tells the Host it runs for a service manager, which restarts only a failed
 * Host: it keeps running while idle (`session-host-bootstrap.ts`).
 */
export const SESSION_HOST_SERVICE_SWITCH = 'openwaggle-host-service'

const HOST_RUN = ['host', 'run'] as const

export function nodeEntryInvocation(argv: readonly string[]) {
  const invocation: NodeEntryInvocation =
    argv.length === HOST_RUN.length && HOST_RUN.every((word, index) => argv[index] === word)
      ? { kind: 'host-run' }
      : { kind: 'command', argv }
  return invocation
}
