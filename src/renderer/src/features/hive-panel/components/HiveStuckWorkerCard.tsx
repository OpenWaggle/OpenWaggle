import { SessionId } from '@shared/types/brand'
import { RefreshCw, Send, SquareArrowOutUpRight } from 'lucide-react'
import { useState } from 'react'
import { useSessionStatusStore } from '@/features/sessions/state'
import type { HiveSession } from '@/queries/session-hive-contract'
import { formatDisplayPathsInText } from '@/shared/lib/display-path'
import { Button } from '@/shared/ui/Button'
import { Textarea } from '@/shared/ui/Textarea'
import { useUIStore } from '@/shell/ui-store'
import {
  type StuckWorkerCard,
  stuckWorkerCard as stuckWorkerCardOf,
  stuckWorkerCardText,
} from '../lib/stuck-worker-card'
import {
  answerStuckWorker,
  retryStuckWorker,
  type StuckWorkerSendResult,
} from '../lib/stuck-worker-send'

/** How a control looks while it waits: `aria-disabled` keeps it focusable, unlike `disabled`. */
const ARIA_DISABLED_CLASS = 'aria-disabled:cursor-not-allowed aria-disabled:opacity-50'
/** Lines the answer box shows before it scrolls. */
const ANSWER_ROWS = 2
/** Finds the card, so the tree row it sits in leaves its clicks alone. */
const STUCK_CARD_SELECTOR = '[data-stuck-worker-card]'

/** Whether an event on a row came from a stuck Worker's card in it, not the row itself. */
export function isFromStuckWorkerCard(event: React.SyntheticEvent) {
  return event.target instanceof Element && event.target.closest(STUCK_CARD_SELECTOR) !== null
}

interface StuckCardProps {
  readonly session: HiveSession
  readonly card: StuckWorkerCard
  readonly onOpenSession: (sessionId: string) => void
}

/**
 * The row a card belongs to: its tree item in the tree, the row's button beside it in By next
 * actor. A sent answer or Retry unmounts the card, so focus goes back to the row, where the tree's
 * keys work, rather than to the page.
 */
function owningRow(control: Element) {
  const card = control.closest(STUCK_CARD_SELECTOR)
  const row =
    card?.closest('[role="treeitem"]') ?? card?.parentElement?.querySelector('[data-hive-row]')
  return row instanceof HTMLElement ? row : null
}

/**
 * Runs one send at a time. A failure says why in a toast and keeps what was typed; a send the Host
 * kept as a Follow-up says that no Run started. Answers whether the text was delivered.
 */
function useStuckSend(title: string) {
  const [sending, setSending] = useState(false)
  const showToast = useUIStore((state) => state.showToast)
  async function run(control: Element, send: () => Promise<StuckWorkerSendResult>) {
    const row = owningRow(control)
    setSending(true)
    // The sends resolve to a result and never throw; finally still frees the controls.
    const result = await send().finally(() => setSending(false))
    if (result.status === 'failed') {
      showToast(`Couldn't send to ${title}: ${result.reason}`, 'error')
      return false
    }
    if (result.status === 'queued') {
      showToast(
        `${title} kept it as a follow-up, so no run started. Open it to resume its queue.`,
        'neutral',
      )
      return true
    }
    row?.focus()
    return true
  }
  return { sending, run }
}

function OpenParentButton({ card, onOpenSession }: Omit<StuckCardProps, 'session'>) {
  const parentId = card.parentSessionId
  if (parentId === null) return null
  return (
    <Button
      leftIcon={<SquareArrowOutUpRight aria-hidden="true" className="size-3" />}
      onClick={() => onOpenSession(String(parentId))}
      size="xs"
      variant="ghost"
    >
      Open {card.parentTitle}
    </Button>
  )
}

function StuckAnswerForm({ session, card, onOpenSession }: StuckCardProps) {
  const [draft, setDraft] = useState('')
  const { sending, run } = useStuckSend(session.title)
  const answer = draft.trim()

  async function submit(control: Element) {
    if (answer === '' || sending) return
    if (await run(control, () => answerStuckWorker(String(session.id), answer))) setDraft('')
  }

  return (
    <form
      className="mt-1.5 flex flex-col gap-1.5"
      onSubmit={(event) => {
        event.preventDefault()
        void submit(event.currentTarget)
      }}
    >
      <Textarea
        aria-label={`Answer ${session.title}`}
        className="px-2 py-1.5 text-xs"
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          // Enter sends, as in the composer; Shift+Enter adds a line.
          if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
          event.preventDefault()
          void submit(event.currentTarget)
        }}
        placeholder="Type your answer…"
        readOnly={sending}
        resize="none"
        rows={ANSWER_ROWS}
        value={draft}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button
          // aria-disabled, not disabled: a disabled button drops the focus it holds.
          aria-disabled={answer === '' || sending}
          className={ARIA_DISABLED_CLASS}
          leftIcon={<Send aria-hidden="true" className="size-3" />}
          size="xs"
          type="submit"
          variant="accent"
        >
          Send answer
        </Button>
        <OpenParentButton card={card} onOpenSession={onOpenSession} />
      </div>
    </form>
  )
}

function StuckRetryActions({ session, card, onOpenSession }: StuckCardProps) {
  const { sending, run } = useStuckSend(session.title)
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-2">
      <Button
        aria-disabled={sending}
        className={ARIA_DISABLED_CLASS}
        leftIcon={<RefreshCw aria-hidden="true" className="size-3" />}
        onClick={(event) => {
          if (sending) return
          void run(event.currentTarget, () => retryStuckWorker(String(session.id)))
        }}
        size="xs"
        variant="accent"
      >
        Retry
      </Button>
      <OpenParentButton card={card} onOpenSession={onOpenSession} />
    </div>
  )
}

/**
 * Under a stuck Worker's row in the Hive panel (ADR 0059): what happened and what the person can
 * do, without opening the Worker. A request for help gets an answer box, sent as the person, which
 * answers it; a failed or lost Run gets Retry, which sends the Worker's last message again. Both
 * offer the parent. It shows only while the shared next-actor rule says the Worker is stuck, and
 * goes once it is not: an answer, a Retry or the parent's next Run clears the state on the Host.
 */
export function HiveStuckWorkerCard({
  session,
  onOpenSession,
}: {
  readonly session: HiveSession
  readonly onOpenSession: (sessionId: string) => void
}) {
  const liveStatus = useSessionStatusStore((state) =>
    state.statuses.get(SessionId(String(session.id))),
  )
  const card = stuckWorkerCardOf(session, liveStatus)
  if (card === null) return null
  // The Worker's reason may name paths; they read relative to its Workspace, as in its chat.
  const roots = [session.worktreePath, session.projectPath].filter(
    (root): root is string => typeof root === 'string' && root !== '',
  )
  const props = { session, card, onOpenSession }
  return (
    <div
      role="group"
      aria-label={`Stuck: ${session.title}`}
      className="mr-2 mb-1.5 ml-10 cursor-auto rounded-md border border-warning/30 bg-warning/5 px-2.5 py-2 select-text"
      data-stuck-worker-card=""
    >
      <p className="text-xs whitespace-pre-line text-text-primary wrap-anywhere">
        {formatDisplayPathsInText(stuckWorkerCardText(card), roots)}
      </p>
      {card.cause === 'help-request' ? (
        <StuckAnswerForm {...props} />
      ) : (
        <StuckRetryActions {...props} />
      )}
    </div>
  )
}
