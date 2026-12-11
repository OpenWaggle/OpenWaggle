import type { SessionId } from '@shared/types/brand'
import type { ReturnedSessionDrafts, SessionDraftHandover } from '@shared/types/session-pop-out'
import { api } from '@/shared/lib/ipc'
import { createRendererLogger } from '@/shared/lib/logger'
import { useUIStore } from '@/shell/ui-store'

const logger = createRendererLogger('session-pop-out-drafts')

/** The draft handover is a chunk of its own: a window loads it only when drafts cross. */
const loadHandover = () => import('./session-draft-handover')

/** A failed filing is tried again after each delay in turn, then the user is told. */
export const RETURNED_DRAFTS_RETRY_DELAYS_MS = [1000, 5000, 20_000] as const

let receiving: Promise<void> = Promise.resolve()
/** Returns this page filed that the main process has not let go of yet, by return. */
const filedHere = new Map<number, Pick<ReturnedSessionDrafts, 'sessionId' | 'returnId'>>()
/** Returns that still wait, whose filing here failed past their text, by Session. */
let textFiledHere = new Map<SessionId, number>()
let failedTakes = 0
let retry: ReturnType<typeof setTimeout> | null = null

/**
 * Reads what waits, files it, then names what it filed so the main process lets it go: a page that
 * reloads before it names them reads them again, and nothing is lost. A return this page already
 * filed is not filed twice when naming it failed.
 */
async function takeAndFile() {
  const named = [...filedHere.values()]
  const waiting = await api.takeReturnedSessionDrafts({ filed: named })
  for (const each of named) filedHere.delete(each.returnId)
  if (waiting.length === 0) {
    textFiledHere.clear()
    return
  }
  const { fileReturnedSessionDrafts } = await import('./returned-drafts-filing')
  const { filed, unfiled, textFiled } = await fileReturnedSessionDrafts(waiting)
  textFiledHere = new Map(textFiled.map((each) => [each.sessionId, each.returnId]))
  for (const { sessionId, returnId } of filed) filedHere.set(returnId, { sessionId, returnId })
  if (filedHere.size > 0) {
    const filedNow = [...filedHere.values()]
    await api.takeReturnedSessionDrafts({ filed: filedNow })
    for (const each of filedNow) filedHere.delete(each.returnId)
  }
  if (unfiled.length > 0) throw new Error(`${String(unfiled.length)} drafts were not filed`)
}

/**
 * The Session's return this page filed and has not named filed yet, or whose filing failed past
 * its text, for a Pop out to say so: the main process then does not give that text to the pop-out
 * again, where it would show twice.
 */
export function unnamedFiledReturnOf(sessionId: SessionId) {
  for (const each of filedHere.values()) if (each.sessionId === sessionId) return each.returnId
  return textFiledHere.get(sessionId)
}

/**
 * A take that failed is tried again a moment later; the drafts wait in the main process meanwhile.
 * After the last try the user is told they wait there, which lasts until the app quits (decision
 * 17): a reload of this window, or the next return, takes them again.
 */
function retryLater(error: unknown) {
  logger.warn('Could not take the drafts a pop-out gave back', { error: String(error) })
  const delay = RETURNED_DRAFTS_RETRY_DELAYS_MS[failedTakes]
  failedTakes += 1
  if (delay === undefined) {
    failedTakes = 0
    useUIStore
      .getState()
      .showToast(
        'Drafts from the pop-out could not be put back. They are kept until you quit, and come back when this window reloads.',
        'error',
      )
    return
  }
  if (retry !== null) clearTimeout(retry)
  retry = setTimeout(() => {
    retry = null
    void receiveReturnedSessionDrafts()
  }, delay)
}

/**
 * The main window files the drafts a closed pop-out gave back (`docs/specs/session-pop-out.md`,
 * "Drafts"). Called as it starts, when the main process says drafts came back, and before it opens
 * a Session it took back, so the Session's composer opens with them. Calls run one after another,
 * so awaiting one also waits for every take before it.
 */
export function receiveReturnedSessionDrafts() {
  receiving = receiving.then(takeAndFile).then(() => {
    failedTakes = 0
  }, retryLater)
  return receiving
}

/**
 * Whether the drafts this window gives up are past a handover's bounds on their own: the main
 * process refuses such an open request unread, with no reason the window can tell apart.
 */
export async function draftsPastHandoverBounds(drafts: SessionDraftHandover) {
  return (await loadHandover()).isPastHandoverBounds(drafts)
}

/** The hand-over under way for each Session: one at a time, or a second would give up nothing. */
const handingOver = new Map<SessionId, Promise<unknown>>()

/**
 * The main window gives the Session's drafts up to its pop-out, then `open` pops it out with them.
 * When the pop-out does not open, the drafts come back to this window as they were. A second Pop
 * out of the same Session waits for the first: started while the first awaits its preview bytes,
 * it would find the drafts gone and open the pop-out without them. It also waits for a return this
 * window is still filing: handed over before the filing ends, the text would open in the pop-out
 * and then land here too. It waits for both to settle: an earlier Pop out that fails must not cut
 * the wait for the filing short.
 */
export function popOutWithDrafts<T>(
  sessionId: SessionId,
  open: (drafts: SessionDraftHandover | undefined) => Promise<T>,
) {
  const before = Promise.allSettled([handingOver.get(sessionId), receiving])
  const result = before.then(() => handOverAndOpen(sessionId, open))
  handingOver.set(sessionId, result)
  const settled = () => {
    if (handingOver.get(sessionId) === result) handingOver.delete(sessionId)
  }
  result.then(settled, settled)
  return result
}

async function handOverAndOpen<T>(
  sessionId: SessionId,
  open: (drafts: SessionDraftHandover | undefined) => Promise<T>,
) {
  const given = await handOver(sessionId)
  try {
    const result = await open(given.drafts)
    given.release()
    return result
  } catch (error) {
    given.restore()
    throw error
  }
}

async function handOver(sessionId: SessionId) {
  const handover = await loadHandover()
  const { handover: drafts, activeKey } = handover.handOverSessionDrafts(sessionId)
  const empty = drafts.drafts.length === 0 && drafts.followUpEdit === undefined
  const previews = empty ? [] : await handover.sessionDraftPreviews(drafts)
  const given: SessionDraftHandover | undefined = empty ? undefined : { ...drafts, previews }
  return {
    // Nothing to give: drafts an earlier pop-out gave back and this window has not taken yet go.
    drafts: given,
    release: () => handover.releaseGivenPreviews(drafts),
    restore: () => handover.restoreSessionDrafts(sessionId, drafts, activeKey),
  }
}
