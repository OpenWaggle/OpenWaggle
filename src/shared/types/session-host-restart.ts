/**
 * How far the person's Session Host restart from the desktop app got (ADR 0109): `restarting` from
 * the press until the restart ends, then what it ended in, in words for the person. A cancelled
 * restart is `idle` again.
 */
export type SessionHostRestartProgress =
  | { readonly state: 'idle' }
  | { readonly state: 'restarting' }
  | { readonly state: 'restarted'; readonly message: string }
  | { readonly state: 'failed'; readonly message: string }

/** What the window shows about this computer's Session Host: the stale banner and the restart. */
export interface StaleSessionHostState {
  /**
   * The Host's user lookup fails while the window's own works: the macOS login it started in has
   * ended. False when either lookup could not be read, and always off macOS.
   */
  readonly stale: boolean
  readonly restart: SessionHostRestartProgress
}
