import type { ChangeRequestTarget } from '@shared/types/change-request-driver'

/*
 * Who keeps a host's live events open for one request (ADR 0109). A stream is opened only for a
 * request someone looks at: a detail shown on the Pull requests page (its reads every minute renew
 * the hold) and a watch that still reads (each poller pass renews it). A hold not renewed within
 * its time closes the stream, so a request nobody shows or watches has none. A host that refuses
 * or drops a stream says nothing, so the watch's 2-minute poll stays for every provider.
 */

export interface LiveEventHoldsOptions {
  /** Follow a request; answers the function that stops following it. */
  readonly follow: (target: ChangeRequestTarget) => () => void
  /** Whether the request's driver offers live events; no stream is held for one that does not. */
  readonly liveEvents: (target: ChangeRequestTarget) => boolean
  readonly keyOf: (target: ChangeRequestTarget) => string
}

interface Hold {
  readonly stop: () => void
  timer: ReturnType<typeof setTimeout>
}

function unrefTimer(run: () => void, ms: number) {
  const timer = setTimeout(run, ms)
  // A hold never keeps the process alive on its own.
  timer.unref?.()
  return timer
}

export function createLiveEventHolds(options: LiveEventHoldsOptions) {
  const holds = new Map<string, Hold>()

  /** Keeps the request's live events open for `ms` more; a later call extends it. */
  function hold(target: ChangeRequestTarget, ms: number) {
    if (!options.liveEvents(target)) return
    const key = options.keyOf(target)
    const release = () => {
      const current = holds.get(key)
      if (current === undefined) return
      holds.delete(key)
      current.stop()
    }
    const existing = holds.get(key)
    if (existing !== undefined) {
      clearTimeout(existing.timer)
      existing.timer = unrefTimer(release, ms)
      return
    }
    const stop = options.follow(target)
    holds.set(key, { stop, timer: unrefTimer(release, ms) })
  }

  return { hold }
}
