/**
 * The `custom` stream event the Session Host publishes while its own Visualization check of a
 * reply's visualization runs, and while the automatic fix Run for it waits or runs (ADR 0111).
 * Live only: nothing persists it, and the renderer keeps it in a store keyed by Session and source
 * path (`visualization-check-status-store.ts`).
 */
export const VISUALIZATION_CHECK_STATUS_EVENT = 'openwaggle.visualization-check-status'

/** How many automatic fix rounds the Host queues for one reply (ADR 0111). */
export const MAX_AUTOMATIC_VISUALIZATION_CHECK_ROUNDS = 2
