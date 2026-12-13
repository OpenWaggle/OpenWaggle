import type { SessionId } from '@shared/types/brand'
import type { UIMessage } from '@shared/types/chat-ui'
import { classifyErrorMessage } from '@shared/types/errors'
import type { WaggleMessageMetadata } from '@shared/types/waggle'
import { useState, useSyncExternalStore } from 'react'
import { api } from '@/shared/lib/ipc'
import { createRendererLogger } from '@/shared/lib/logger'
import type * as TurnFailureCardModule from '../lib/durable-turn-failure'
import type { TurnFailureCard } from '../lib/durable-turn-failure'

type TurnFailureCardCode = typeof TurnFailureCardModule

const logger = createRendererLogger('turn-failure-card')

/*
 * The card's code (`durable-turn-failure.ts`: the Host's redaction, the stored dismissals) loads
 * the first time a window has a Run error or shows a transcript that ends in an error. Most
 * windows never show a failure, so it stays out of the initial bundle. Until it has loaded (a few
 * milliseconds, once per window) a restored failure shows no card, so the raw provider text never
 * shows in its place.
 */
let code: TurnFailureCardCode | undefined
let loading: Promise<TurnFailureCardCode | undefined> | undefined

const listeners = new Set<() => void>()

function notify() {
  for (const listener of listeners) listener()
}

function loadCardCode() {
  loading ??= import('../lib/durable-turn-failure').then(
    (loaded) => {
      code = loaded
      loaded.subscribeToTurnFailureCards(notify)
      notify()
      return loaded
    },
    (error: unknown) => {
      // A chunk that did not load (an update replaced the build's files) shows no card, and the
      // next view of a failure asks for it again.
      loading = undefined
      logger.warn('The error card code did not load', {
        error: error instanceof Error ? error.message : String(error),
      })
      return undefined
    },
  )
  return loading
}

function subscribeLoading(listener: () => void) {
  listeners.add(listener)
  void loadCardCode()
  return () => {
    listeners.delete(listener)
  }
}

const subscribeNothing = () => () => {}

const NO_CARD: TurnFailureCard = { error: undefined, dismissedError: null, dismiss() {} }

const cardCodeSnapshot = () => code?.restoredTurnFailures()

/**
 * The error card of the Session's latest turn (`durable-turn-failure.ts`). `settled`: the
 * transcript is the Session's own and complete and no Run is working on it, so its last message
 * says how the latest turn ended.
 */
export function useTurnFailureCard(
  sessionId: SessionId | null,
  liveError: Error | undefined,
  messages: readonly UIMessage[],
  waggleMetadataLookup: Readonly<Record<string, WaggleMessageMetadata>>,
  settled: boolean,
) {
  const endsInError = settled && messages.at(-1)?.metadata?.error !== undefined
  const cardCode = useSyncExternalStore(
    liveError || endsInError ? subscribeLoading : subscribeNothing,
    cardCodeSnapshot,
  )
  // A Run error dismissed here, which stays dismissed when the code does not load to store it.
  const [dismissedHere, setDismissedHere] = useState<Error | null>(null)
  const liveDismissedHere = liveError !== undefined && dismissedHere === liveError
  if (cardCode) {
    const card =
      cardCode.cardFor(
        sessionId,
        liveError,
        endsInError ? messages : undefined,
        waggleMetadataLookup,
        classifyErrorMessage,
        api,
      ) ?? NO_CARD
    return liveDismissedHere && card.error === liveError
      ? { ...card, dismissedError: liveError.message }
      : card
  }
  // A Run error this window received shows at once, as before; its Dismiss hides it at once and
  // is stored once the code loads.
  return liveError
    ? {
        error: liveError,
        dismissedError: liveDismissedHere ? liveError.message : null,
        dismiss: () => {
          setDismissedHere(liveError)
          void loadCardCode().then((loaded) => loaded?.dismissLiveError(sessionId, liveError))
        },
      }
    : NO_CARD
}
