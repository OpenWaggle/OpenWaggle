import type { SessionId } from '@shared/types/brand'
import type { SessionDraftHandover } from '@shared/types/session-pop-out'
import { useComposerStore, useQueuedMessageEditStore } from '@/features/composer/state'
import { api } from '@/shared/lib/ipc'
import { createRendererLogger } from '@/shared/lib/logger'
import { useUIStore } from '@/shell/ui-store'
import {
  receiveSessionDrafts,
  sessionDraftPreviews,
  snapshotSessionDrafts,
} from './session-draft-handover'

const logger = createRendererLogger('session-pop-out-drafts')

/** How long the pop-out lets its drafts change before it sends them. */
export const POP_OUT_DRAFT_SYNC_DELAY_MS = 250

/** What a sync says, without its previews: an unchanged one is not sent again. */
function signature(handover: SessionDraftHandover) {
  return JSON.stringify({ ...handover, previews: [] })
}

function tellDraftNotSaved() {
  useUIStore
    .getState()
    .showToast(
      'This draft could not be saved outside this window. Copy what you need before you close it.',
      'error',
    )
}

/** What the user has put in the composer: its text and its attachments. */
function typed(state: {
  readonly input: string
  readonly attachments: readonly { readonly id: string }[]
}) {
  return JSON.stringify([state.input, state.attachments.map((attachment) => attachment.id)])
}

/**
 * While the pop-out cannot read its drafts it saves none; the first time the user types then, they
 * are told, as for a refused sync: a close now gives back the older drafts, not this text. Only
 * typing counts, not another change to the composer's store, as its own mount. Returns what stops
 * watching.
 */
export function tellWhenTypedWhileUnsaved() {
  const before = typed(useComposerStore.getState())
  let told = false
  return useComposerStore.subscribe((state) => {
    if (told || typed(state) === before) return
    told = true
    tellDraftNotSaved()
  })
}

/**
 * Tells the user, once until a sync goes through, that the main process did not take the pop-out's
 * drafts: every later sync would fail the same way, and closing the pop-out would give back an
 * older draft.
 */
function refusedSyncNotice() {
  let told = false
  return {
    tell: (error: unknown) => {
      logger.warn('The main process refused the pop-out drafts', { error: String(error) })
      if (told) return
      told = true
      tellDraftNotSaved()
    },
    clear: () => {
      told = false
    },
  }
}

/**
 * The pop-out files the drafts it started with, then keeps the main process's copy current: a
 * reload reads it back, and the main window takes it when the pop-out closes. Each image's bytes
 * cross once; later syncs name only previews the main process does not have.
 *
 * `late`: the first read failed and the user may have typed since. What the composer holds now
 * goes at once: taken as sent, it waited for the next change, and a reload lost it.
 */
export function startPopOutDraftSync(
  sessionId: SessionId,
  initial: SessionDraftHandover | null,
  late = false,
) {
  const sentPreviews = new Set(initial?.previews.map((preview) => preview.attachmentId) ?? [])
  if (initial !== null) receiveSessionDrafts(sessionId, initial)
  const startedWith = initial === null ? snapshotSessionDrafts(sessionId) : initial
  let lastSent = late ? '' : signature(startedWith)
  let timer: ReturnType<typeof setTimeout> | null = null
  let sending = Promise.resolve()
  // A sync on its way that has not reached the main process yet: it waits for preview bytes, or
  // for the one before it.
  let unsent = false

  const refused = refusedSyncNotice()
  const send = (final: boolean) => {
    if (timer !== null) clearTimeout(timer)
    timer = null
    unsent = true
    sending = sending
      .then(async () => {
        const handover = snapshotSessionDrafts(sessionId)
        const sent = signature(handover)
        if (!final && sent === lastSent) {
          unsent = false
          return
        }
        const previews = await sessionDraftPreviews(handover, sentPreviews)
        unsent = false
        try {
          await api.syncSessionPopOutDrafts({
            sessionId,
            handover: { ...handover, previews },
            final,
          })
        } catch (error) {
          refused.tell(error)
          // As the pop-out closes: what fits, its text and attachments without preview bytes.
          if (!final || previews.length === 0) return
          await api.syncSessionPopOutDrafts({ sessionId, handover, final })
        }
        refused.clear()
        lastSent = sent
        for (const preview of previews) sentPreviews.add(preview.attachmentId)
      })
      .catch((error: unknown) => {
        logger.warn('Could not send the pop-out drafts', { error: String(error) })
      })
    return sending
  }
  const schedule = () => {
    timer ??= setTimeout(() => void send(false), POP_OUT_DRAFT_SYNC_DELAY_MS)
  }
  // The page goes (a reload): what changed in the last moments, or a sync still on its way, is sent
  // now, in this task, since nothing asynchronous finishes after it. Images it has not sent yet
  // cross without their preview.
  const flush = () => {
    if (timer === null && !unsent) return
    if (timer !== null) clearTimeout(timer)
    timer = null
    const handover = snapshotSessionDrafts(sessionId)
    void api.syncSessionPopOutDrafts({ sessionId, handover, final: false }).catch(() => undefined)
  }
  window.addEventListener('pagehide', flush)
  if (late) schedule()
  const unsubscribers = [
    useComposerStore.subscribe(schedule),
    useQueuedMessageEditStore.subscribe(schedule),
    // The pop-out is closing: everything it has, once more, which the close waits for. When its
    // Session was archived or deleted, its drafts go first, attachments and Follow-up edit too.
    api.onSessionPopOutDraftsRequested((request) => {
      if (request.sessionId !== sessionId) return
      if (request.discard) useComposerStore.getState().clearScopedDraftsForSession(sessionId)
      void send(true)
    }),
  ]
  return () => {
    if (timer !== null) clearTimeout(timer)
    window.removeEventListener('pagehide', flush)
    for (const unsubscribe of unsubscribers) unsubscribe()
  }
}
