import type * as NodeSocket from '@effect/platform-node/NodeSocket'

/**
 * The Node socket of one accepted Local Session connection, as Effect's socket server hands it to
 * the connection's handler (`NodeSocket.NetSocket`). The connection reads it with `pause` and
 * `resume`, which the machine lanes' backpressure relies on, and writes 1 MiB slices whose
 * completion callbacks feed the outbound byte budget, so it keeps the Node socket rather than
 * Effect's pull-based `Socket`.
 */
export type LocalSessionSocket = (typeof NodeSocket.NetSocket)['Service']
