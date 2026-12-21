import type { SessionLatestRunSummary } from '@shared/types/session'

/** A Run main settled because its Session Host exited first (`hostLost`), and when. */
export interface HostLostRun {
  readonly runId?: string
  readonly lostAt: number
}

/**
 * Whether the window still shows its own record of a lost Run: the Host has no newer one. The Host
 * that starts next records the Run as interrupted by Host loss, later than the window lost it.
 */
export function hostLostRunShown(
  lost: HostLostRun | undefined,
  latestRun: SessionLatestRunSummary | undefined,
): lost is HostLostRun {
  return lost !== undefined && (latestRun?.updatedAt ?? 0) < lost.lostAt
}
