import type { SessionId } from '@shared/types/brand'
import { api } from '@/shared/lib/ipc'
import { createRendererLogger } from '@/shared/lib/logger'
import { startPopOutDraftSync, tellWhenTypedWhileUnsaved } from './pop-out-draft-sync'

const logger = createRendererLogger('session-pop-out-drafts')

/** A read that failed is tried again after each delay in turn, then after the last, for good. */
export const POP_OUT_DRAFT_READ_RETRY_DELAYS_MS = [500, 2000, 10_000] as const

/** The page's one start: a boot tried again after another chunk failed reuses it. */
let started: Promise<void> | null = null

async function readDrafts(sessionId: SessionId) {
  try {
    return { read: true, drafts: await api.readSessionPopOutDrafts({ sessionId }) } as const
  } catch (error) {
    logger.warn('Could not read the popped-out Session drafts', { error: String(error) })
    return { read: false } as const
  }
}

/** Reads until a read works, however long that takes; the page's life bounds it. */
async function readUntilItWorks(sessionId: SessionId) {
  for (let attempt = 0; ; attempt += 1) {
    const delay =
      POP_OUT_DRAFT_READ_RETRY_DELAYS_MS[attempt] ?? POP_OUT_DRAFT_READ_RETRY_DELAYS_MS.at(-1)
    await new Promise((resolve) => setTimeout(resolve, delay))
    const result = await readDrafts(sessionId)
    if (result.read) return result.drafts
  }
}

/**
 * A pop-out's drafts, from its start (`docs/specs/session-pop-out.md`, "Popping out, returning and closing"): it reads the
 * Session's latest drafts before its chat renders, sends them to the main process as they change,
 * and once more when it is asked to as it closes. Runs once for the page's life, however many
 * times its boot is tried. Only a pop-out loads this module, with its boot chunk.
 *
 * A read that fails is not taken as "no drafts": the main process may hold drafts this page could
 * not read, and its first sync would replace them. It sends nothing, and answers no close, until a
 * read works; what the user typed meanwhile is joined to what it read.
 */
export function startPopOutDrafts(sessionId: SessionId) {
  started ??= (async () => {
    const first = await readDrafts(sessionId)
    if (first.read) {
      startPopOutDraftSync(sessionId, first.drafts)
      return
    }
    const stopTelling = tellWhenTypedWhileUnsaved()
    void readUntilItWorks(sessionId).then((drafts) => {
      stopTelling()
      startPopOutDraftSync(sessionId, drafts, true)
    })
  })()
  return started
}
