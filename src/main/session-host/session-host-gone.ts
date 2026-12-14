import { awaitWithSignal } from './await-with-signal'

/** Whether the endpoint refuses connections outright; a timed-out connect is not a refusal. */
export type EndpointListenerProbe = (endpoint: string, signal: AbortSignal) => Promise<boolean>

/**
 * Whether a lost subscription should ask if the Host is gone, and what to do when it is: the
 * stream ended and nothing listens at the endpoint. A frozen Host still listens.
 */
export interface HostGoneWatch {
  readonly worthProbing: () => boolean
  readonly onGone: () => void
}

/** Asks the endpoint whether a Host still listens after a lost subscription; never throws. */
export async function noticeHostGone(input: {
  readonly endpoint: string
  readonly probe: EndpointListenerProbe | undefined
  readonly watch: HostGoneWatch | undefined
  readonly signal: AbortSignal
}) {
  const { probe, watch } = input
  if (!probe || !watch?.worthProbing()) return
  try {
    if (await awaitWithSignal(probe(input.endpoint, input.signal), input.signal)) watch.onGone()
  } catch {
    // An aborted or failed probe says nothing about the Host; the next lost subscription asks.
  }
}
