import type { SessionId } from '@shared/types/brand'
import type { UIMessage } from '@shared/types/chat-ui'
import type { classifyErrorMessage } from '@shared/types/errors'
import type { OpenWaggleStartupApi } from '@shared/types/openwaggle-api-startup'
import type { WaggleMessageMetadata } from '@shared/types/waggle'
import { userFacingErrorText } from '@shared/utils/user-facing-error'
import {
  dismissTurnFailures,
  subscribeToTurnFailureDismissals,
  turnFailureDismissals,
} from '../state/turn-failure-dismissal-store'

/*
 * The error card of a failed turn, and its Dismiss. A Run error this window received wins; with
 * none, a Session whose shown path ends in a failed reply shows that reply's failure, so the card
 * and its Retry come back wherever the Session is shown again (after a switch, a reload, a pop-out
 * or its return): the Run's error is page state only the window watching the Run receives, the
 * failed reply's `metadata.error` is on the transcript.
 *
 * Loaded on demand by `useTurnFailureCard` the first time a window shows a card or a transcript
 * that ends in an error, so a window that never shows a failure never loads the Host's redaction
 * or the stored dismissals. It imports no module the initial bundle has: a chunk loaded on demand
 * that imports one splits that module into a chunk of its own, one more request at every start.
 * So the classifier and the preload API, which the initial bundle has, are passed in.
 */

type Classify = typeof classifyErrorMessage

export interface TurnFailureCard {
  readonly error: Error | undefined
  /** The shown error's message when the user dismissed it (the row compares the text). */
  readonly dismissedError: string | null
  readonly dismiss: () => void
}

// One card error per failed reply, so its row keeps its identity across renders.
const errorByReply = new WeakMap<UIMessage, Error>()
// The live error objects the user dismissed: a later failure that reads the same is a new card.
const dismissedLiveErrors = new WeakSet<Error>()
const dismissByError = new WeakMap<Error, () => void>()

/**
 * The card's error as the Host reported the failure live: classified on the raw text, then the
 * same redacted, home-shortened detail. The code rides on `cause`, so a cut detail keeps the
 * headline (`ChatErrorDisplay`).
 */
function reportedError(
  reply: UIMessage,
  classify: Classify,
  preload: Partial<OpenWaggleStartupApi>,
) {
  let error = errorByReply.get(reply)
  if (!error) {
    const classified = classify(reply.metadata?.error ?? '')
    // The preload's home directory: absent outside Electron and in most tests.
    const home = preload.getHomeDirectory?.() ?? null
    error = new Error(userFacingErrorText(classified.message, home), {
      cause: classified.code,
    })
    errorByReply.set(reply, error)
  }
  return error
}

/** The reply the shown path ends with, if it failed and is not a Waggle response (its own row). */
function failedReply(
  messages: readonly UIMessage[] | undefined,
  waggleMetadataLookup: Readonly<Record<string, WaggleMessageMetadata>>,
) {
  const reply = messages?.at(-1)
  return reply?.role === 'assistant' &&
    reply.metadata?.error !== undefined &&
    waggleMetadataLookup[reply.id] === undefined
    ? reply
    : undefined
}

/**
 * A restored failure is dismissed when its reply was created no later than the Session's last
 * Dismiss. A reply with no creation time counts as new, so it shows.
 */
function isDismissed(reply: UIMessage, sessionId: SessionId | null) {
  const createdAtMs = reply.createdAt?.getTime()
  const dismissedAtMs = sessionId === null ? undefined : turnFailureDismissals().get(sessionId)
  return createdAtMs !== undefined && dismissedAtMs !== undefined && createdAtMs <= dismissedAtMs
}

// Function declarations hoist, so `cardFor` is defined here.
let restored = { cardFor }
const listeners = new Set<() => void>()

function changed() {
  restored = { cardFor }
  for (const listener of listeners) listener()
}

/** Dismiss also stores the time: every failure shown so far was created before it. */
function dismissFor(sessionId: SessionId | null, error: Error, live: boolean) {
  let dismiss = dismissByError.get(error)
  if (!dismiss) {
    dismiss = () => {
      if (live) dismissedLiveErrors.add(error)
      if (sessionId === null) changed()
      else dismissTurnFailures(sessionId, Date.now())
    }
    dismissByError.set(error, dismiss)
  }
  return dismiss
}

/**
 * The card for a Session: its live Run error, or else the failure its shown path ends with (pass
 * `messages` only when the transcript is the Session's own, loaded, and no Run is working).
 */
function cardFor(
  sessionId: SessionId | null,
  liveError: Error | undefined,
  messages: readonly UIMessage[] | undefined,
  waggleMetadataLookup: Readonly<Record<string, WaggleMessageMetadata>>,
  classify: Classify,
  preload: Partial<OpenWaggleStartupApi>,
): TurnFailureCard | undefined {
  if (liveError) {
    return {
      error: liveError,
      dismissedError: dismissedLiveErrors.has(liveError) ? liveError.message : null,
      dismiss: dismissFor(sessionId, liveError, true),
    }
  }
  const reply = failedReply(messages, waggleMetadataLookup)
  if (!reply) return undefined
  const error = reportedError(reply, classify, preload)
  return {
    error,
    dismissedError: isDismissed(reply, sessionId) ? error.message : null,
    dismiss: dismissFor(sessionId, error, false),
  }
}

subscribeToTurnFailureDismissals(changed)

/** Dismiss of a Run error's card shown before this module had loaded. */
export function dismissLiveError(sessionId: SessionId | null, liveError: Error) {
  dismissFor(sessionId, liveError, true)()
}

/** A new value after every dismissal, so a component reading it shows the change. */
export function restoredTurnFailures() {
  return restored
}

export function subscribeToTurnFailureCards(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
