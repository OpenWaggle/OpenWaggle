/** One desktop app's connection to the Host's desktop services. */
export interface DesktopLease {
  readonly id: string
  readonly guiInstanceId: string
  lastSeen: number
  ready: boolean
  polling: boolean
  draining: boolean
  /**
   * The queue revision read before the last fences this desktop was sent. A poll waits from here,
   * not from its own start: a fence released between two polls has no command to announce it.
   */
  seenRevision: number
}

export function createDesktopLease(guiInstanceId: string, seenRevision: number) {
  return {
    id: globalThis.crypto.randomUUID(),
    guiInstanceId,
    lastSeen: Date.now(),
    ready: false,
    polling: false,
    draining: false,
    seenRevision,
  } satisfies DesktopLease
}
