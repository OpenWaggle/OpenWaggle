import type { SessionLatestRunSummary } from '@shared/types/session'

/** A Run main settled because its Session Host exited first (`hostLost`), and when. */
export interface HostLostRun {
  readonly runId?: string
  readonly lostAt: number
}

/**
 * Whether the window still shows its own record of a lost Run: the Host has no newer one. The Host
 * that starts next records the Run as interrupted by Host loss, later than the window lost it.
 *
 * A latest Run that a caller stopped (`interrupted`) was settled by its Host before the Host went,
 * so it was not lost, even when the window missed that settlement and settled the Run itself: a
 * Session Host restart stops its Runs as the restart, and their transcript says "Stopped by the
 * Session Host restart" (ADR 0109). A Run the restart had to kill keeps the card.
 */
export function hostLostRunShown(
  lost: HostLostRun | undefined,
  latestRun: SessionLatestRunSummary | undefined,
): lost is HostLostRun {
  return (
    lost !== undefined &&
    latestRun?.status !== 'interrupted' &&
    (latestRun?.updatedAt ?? 0) < lost.lostAt
  )
}
