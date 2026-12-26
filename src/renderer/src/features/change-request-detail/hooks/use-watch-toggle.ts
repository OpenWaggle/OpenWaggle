import type { ChangeRequestLinkedSession } from '@shared/types/change-request-linked-sessions'
import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'
import { useLinkedChangeRequestActions } from '@/queries/linked-change-requests'
import { WATCH_CHECKS_FINISHED_EXPLANATION } from '../model/detail-words'

/** A start or stop on its way. */
export interface WatchTogglePending {
  readonly value: boolean
  readonly set: (pending: boolean) => void
}

/**
 * What the row's Watch and its ⋯ menu item share: where the sentences go (a refusal, and why Watch
 * is off), and the pending state. The menu unmounts its item when it closes, so the state is the
 * parent's: reopened, the item still shows the start under way and does not send a second one.
 */
interface WatchParts {
  readonly onNotice: (message: string | null) => void
  readonly onExplain: (message: string) => void
  readonly watchPending: WatchTogglePending
}

/**
 * A watch lasts until the head's checks finish. Once they have, the Host ends a new watch on its
 * first read with nothing to say (`change-request-watch-poller.ts`), so Watch flicked to Watching
 * and back without a word. With no checks, or none read yet, the Host still waits for some.
 */
function checksFinished(page: ChangeRequestPageDetail) {
  return page.detail.checksState === 'passing' || page.detail.checksState === 'failing'
}

/**
 * Starts or stops the linked Session's watch of the request (Change request watch), from the row's
 * Watch or its item in the ⋯ menu. A refusal's sentence goes to `onNotice`. `off` while there is
 * nothing left to watch: pressing it says why rather than starting a watch that ends at once.
 */
export function useWatchToggle(
  session: ChangeRequestLinkedSession,
  page: ChangeRequestPageDetail,
  notices: WatchParts,
) {
  const actions = useLinkedChangeRequestActions(session.sessionId)
  const pending = notices.watchPending.value
  const setPending = notices.watchPending.set
  const off = !session.watching && checksFinished(page)
  const url = page.detail.url
  const toggle = async () => {
    if (pending) return
    if (off) {
      notices.onExplain(WATCH_CHECKS_FINISHED_EXPLANATION)
      return
    }
    setPending(true)
    notices.onNotice(null)
    try {
      const result = session.watching
        ? await actions.stopWatch({ url })
        : await actions.startWatch({ url }, 'checks')
      if (result.status === 'refused' || result.status === 'failed') {
        notices.onNotice(result.message ?? 'The watch did not change.')
      }
    } finally {
      setPending(false)
    }
  }
  const title = session.watching
    ? `“${session.title}” is watching this request. Click to stop.`
    : `Watch until checks finish. “${session.title}” hears when they fail or pass.`
  return {
    pending,
    toggle,
    off,
    title: off ? WATCH_CHECKS_FINISHED_EXPLANATION : title,
    label: session.watching ? 'Watching' : 'Watch',
  }
}
