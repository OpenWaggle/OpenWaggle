import type { FollowUpQueuePauseReason } from '@shared/types/session-control-queue'
import { DOCKED_HEADER_ATTRIBUTE } from '@/shared/lib/docked-card-reveal'
import { QueueHeaderRow } from './QueueHeaderRow'

/*
 * What paused the queue, as the Host recorded it. Without it the dock said only "Queue paused",
 * which after a failed Run read as the app ignoring the messages.
 */
const PAUSE_REASON_COPY = {
  requested: 'Paused on request. Resume to send these messages.',
  'run-failed':
    'Paused because the last Run failed. Resume to send these, or send a new message to try again.',
  'run-interrupted': 'Paused because the last Run was stopped. Resume to send these messages.',
  'run-timed-out':
    'Paused because the last Run timed out waiting for a response. Resume to send these messages.',
  'parent-limit':
    'Agents’ messages wait because agents are running as many Workers as the limits allow. Yours still send. Resume to send theirs now.',
  'host-lost': 'Paused because OpenWaggle stopped during a Run. Resume to send these messages.',
  'profile-revoked':
    'Paused because the access profile that sent these messages was revoked. Send the first one as you, or dismiss it.',
} as const satisfies Record<FollowUpQueuePauseReason, string>

const UNKNOWN_PAUSE_COPY = 'The queue is paused. Resume to send these messages.'

export function QueueHeader({
  count,
  line,
  headNeedsAttention,
  isChangingState,
  queueState,
  pauseReason,
  onResume,
  onPause,
}: {
  readonly count: number
  /** The queue's line is its bottom row (a short chat): only the pause reason shows up here. */
  readonly line: boolean
  readonly headNeedsAttention: boolean
  readonly isChangingState: boolean
  readonly queueState: 'running' | 'paused'
  readonly pauseReason: FollowUpQueuePauseReason | undefined
  readonly onResume: () => void
  readonly onPause: () => void
}) {
  if (line && queueState !== 'paused') return null
  return (
    // In a small chat the heading stays at the dock's top while the rows scroll under it, under a
    // folded request's line where one pins there, rounded as the queue's top is, which it covers.
    // With touch it keeps Pause's hit area off the first row's, which the rows' gap alone did not.
    <div
      {...{ [DOCKED_HEADER_ATTRIBUTE]: '' }}
      className="flex flex-col gap-0.5 px-1 chat-small:sticky chat-small:top-0 chat-small:z-10 chat-small:-mx-2.5 chat-small:-mt-2 chat-small:rounded-t-xl chat-small:bg-bg-secondary chat-small:px-3.5 chat-small:pt-2 chat-small:pb-1 chat-small:pointer-coarse:pb-2"
    >
      {line ? null : (
        <QueueHeaderRow
          count={count}
          headNeedsAttention={headNeedsAttention}
          isChangingState={isChangingState}
          queueState={queueState}
          onResume={onResume}
          onPause={onPause}
        />
      )}
      {queueState === 'paused' ? (
        <p className="text-xs leading-normal text-text-tertiary">
          {pauseReason ? PAUSE_REASON_COPY[pauseReason] : UNKNOWN_PAUSE_COPY}
        </p>
      ) : null}
    </div>
  )
}
