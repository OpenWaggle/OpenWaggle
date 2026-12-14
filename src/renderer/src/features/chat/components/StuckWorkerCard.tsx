import type { SessionId } from '@shared/types/brand'
import { useNavigate } from '@tanstack/react-router'
import { LifeBuoy, RefreshCw, SquareArrowOutUpRight } from 'lucide-react'
import { useState } from 'react'
import { hiveNextActorLabel } from '@/queries/session-hive-next-actor'
import { Button } from '@/shared/ui/Button'
import { useStuckWorker } from '../hooks/useStuckWorker'
import { focusComposerInput } from '../lib/pending-request-focus'
import {
  type StuckWorkerCard as StuckWorkerCardModel,
  stuckWorkerCardText,
} from '../lib/stuck-worker-card'
import { useChatDisplayText } from './ChatDisplayPathContext'

function StuckWorkerActions({
  card,
  onRetry,
}: {
  readonly card: StuckWorkerCardModel
  readonly onRetry: (() => Promise<void>) | undefined
}) {
  const navigate = useNavigate()
  const [retrying, setRetrying] = useState(false)
  const parentId = card.parentSessionId
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 pointer-coarse:gap-3">
      {card.cause === 'help-request' ? (
        <Button size="xs" variant="accent" onClick={focusComposerInput}>
          Answer it yourself
        </Button>
      ) : onRetry === undefined ? null : (
        <Button
          disabled={retrying}
          leftIcon={<RefreshCw aria-hidden="true" className="size-3" />}
          onClick={() => {
            setRetrying(true)
            void onRetry().finally(() => setRetrying(false))
          }}
          size="xs"
          variant="accent"
        >
          Retry
        </Button>
      )}
      {parentId === null ? null : (
        <Button
          leftIcon={<SquareArrowOutUpRight aria-hidden="true" className="size-3" />}
          onClick={() => {
            void navigate({ to: '/sessions/$sessionId', params: { sessionId: String(parentId) } })
          }}
          size="xs"
          variant="ghost"
        >
          Open {card.parentTitle}
        </Button>
      )}
    </div>
  )
}

/**
 * A Worker only the person can unblock (ADR 0059): it asked its parent for help, or its last Run
 * failed or was cut off, and its parent has no Run and nothing queued, so no agent will pick it
 * up. It docks above the composer where an approval or a question would, while the shared
 * next-actor rule says the Worker is stuck, and goes as soon as it is not: an answer, a Retry or
 * the parent's next Run clears the Delegation's state on the Host.
 */
export function StuckWorkerCard({
  sessionId,
  onRetry,
}: {
  readonly sessionId: SessionId | null
  readonly onRetry: (() => Promise<void>) | undefined
}) {
  const card = useStuckWorker(sessionId)
  if (card === null) return null
  return <StuckWorkerCardView card={card} onRetry={onRetry} sessionId={sessionId} />
}

function StuckWorkerCardView({
  card,
  sessionId,
  onRetry,
}: {
  readonly card: StuckWorkerCardModel
  readonly sessionId: SessionId | null
  readonly onRetry: (() => Promise<void>) | undefined
}) {
  // The Worker's reason may name paths; they read as the rest of the chat shows them.
  const text = useChatDisplayText(stuckWorkerCardText(card))
  const titleId = `stuck-worker-${String(sessionId)}`
  return (
    <section
      aria-labelledby={titleId}
      className="border-b border-border/60 px-4 pt-2.5 pb-2.5"
      data-stuck-worker-card=""
    >
      <div className="flex items-center gap-2">
        <LifeBuoy aria-hidden="true" className="size-3.5 shrink-0 text-warning" />
        <span className="text-xs font-semibold tracking-widest text-warning uppercase" id={titleId}>
          {hiveNextActorLabel('stuck', card.parentTitle).label}
        </span>
      </div>
      <p className="mt-1 text-xs whitespace-pre-line text-text-primary wrap-anywhere">{text}</p>
      <StuckWorkerActions card={card} onRetry={onRetry} />
    </section>
  )
}
