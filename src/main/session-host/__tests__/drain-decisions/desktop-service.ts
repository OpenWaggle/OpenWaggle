import type { DesktopServiceRequest } from '@shared/types/desktop-service'

/**
 * What a draining Session Host does with each `desktop-service-v1` operation of the desktop app
 * (ADR 0079). A drain waits for the Runs already going, and a Run may need the desktop app for
 * its browser tabs until it ends, so whatever keeps that app serving the Run is `admitted`. An
 * operation that would start new work for the Host would be `refused`; none of this contract
 * does, as the desktop app only answers commands the Host's own work sends it. The type makes the
 * table decide every operation the contract has, so a new one cannot be forgotten.
 */
export const DESKTOP_SERVICE_DRAIN_DECISIONS = {
  /*
   * A person who reopens the app during the drain to watch the Run gets a working desktop for it.
   * Registering only creates the lease and records the app as the desktop owner; commands still
   * come only from work already going, as the drain refuses new Runs, and the lease does not hold
   * the drain (the poll and heartbeat that keep it are drain-neutral).
   */
  register: 'admitted',
  // The same registration after the person attested an unclean previous desktop left nothing
  // running (ADR 0049); refusing it would stop the app's desktop bridge for good.
  recoverOwner: 'admitted',
  // The last step of registration: the app restored its fences and takes commands.
  ready: 'admitted',
  // Hands the app the Run's commands and their cancellations, and keeps its lease fresh.
  poll: 'admitted',
  // Keeps the lease of the app that serves the Run fresh.
  heartbeat: 'admitted',
  // Delivers a command's result to the Run waiting for it.
  complete: 'admitted',
  // Removes a fence the app released; it ends a mutation, never starts one.
  acknowledgeReleased: 'admitted',
  // The app quits: it stops taking commands and settles the ones it holds.
  prepareDisconnect: 'admitted',
  // The quit did not finish: the app takes commands again for the Run.
  resumeDesktop: 'admitted',
  // Ends the app's lease as it quits.
  disconnect: 'admitted',
  // Records that the app that quit closed its native resources, so the next launch is not paused.
  markClosed: 'admitted',
} as const satisfies Record<DesktopServiceRequest['operation'], 'admitted' | 'refused'>
