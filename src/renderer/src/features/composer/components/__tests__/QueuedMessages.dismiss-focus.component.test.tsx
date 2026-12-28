import { SessionId } from '@shared/types/brand'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SessionFollowUpQueueSnapshot } from '@/features/chat/hooks'
import { useOptimisticSteerStore } from '@/features/chat/state'
import { queueItem, snapshotOf } from '../../hooks/__tests__/queued-message-edit.test-support'
import { useQueuedMessageChangesStore } from '../../state/queued-message-changes-store'
import { QueuedMessages } from '../QueuedMessages'

/** The Host's queue as the dock reads it; a withdrawal waits for the test to answer it. */
const host = vi.hoisted(() => {
  const snapshot: SessionFollowUpQueueSnapshot = {
    state: 'running',
    revision: 0,
    activeRunId: null,
    items: [],
    waitingOnEdit: false,
  }
  return { snapshot, withdraw: vi.fn<(followUpId: string) => Promise<void>>() }
})

vi.mock('@/features/chat/hooks/useSessionFollowUpQueue', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useSessionFollowUpQueue: () => ({
    snapshot: host.snapshot,
    error: null,
    current: () => host.snapshot,
    refresh: () => Promise.resolve(host.snapshot),
    withdraw: host.withdraw,
    reorder: vi.fn(async () => undefined),
  }),
}))

const SESSION = SessionId('session-a')
const A = queueItem({ id: 'a', text: 'first' })
const B = queueItem({ id: 'b', text: 'second' })
const C = queueItem({ id: 'c', text: 'third' })
const answers: PromiseWithResolvers<void>[] = []

/** The dock where the chat mounts it: above the composer's input, in the composer form. */
function renderDock() {
  return render(
    <div data-chat-composer-form="true">
      <QueuedMessages sessionId={SESSION} onSteer={vi.fn()} isStreaming onToast={vi.fn()} />
      <div aria-label="Message input" contentEditable role="textbox" tabIndex={0} />
    </div>,
  )
}

const dismissButton = (text: string) =>
  screen.getByRole('button', { name: `Dismiss queued message: ${text}` })

/** Dismisses from the keyboard: the button has focus when it is pressed. */
function dismiss(text: string) {
  dismissButton(text).focus()
  fireEvent.click(dismissButton(text))
}

beforeEach(() => {
  host.snapshot = snapshotOf([A, B, C], 4)
  answers.length = 0
  host.withdraw.mockReset()
  host.withdraw.mockImplementation(() => {
    const answer = Promise.withResolvers<void>()
    answers.push(answer)
    return answer.promise
  })
  useQueuedMessageChangesStore.setState({ sessions: new Map() })
  useOptimisticSteerStore.setState({ pendingPromotions: new Map() })
})

afterEach(async () => {
  for (const answer of answers.splice(0)) answer.resolve()
  await act(async () => {
    for (let index = 0; index < 10; index += 1) await Promise.resolve()
  })
})

describe('focus when a dismissed queued message leaves', () => {
  it('moves to the next message’s Dismiss, and stays there when the Host refuses', async () => {
    renderDock()

    dismiss('second')

    expect(document.activeElement).toBe(dismissButton('third'))
    await act(async () => answers[0]?.reject(new Error('The Host is busy.')))
    await act(async () => {
      for (let index = 0; index < 10; index += 1) await Promise.resolve()
    })
    expect(dismissButton('second')).toBeInTheDocument()
    expect(document.activeElement).toBe(dismissButton('third'))
  })

  it('moves from the last message to the previous one’s Dismiss', () => {
    renderDock()

    dismiss('third')

    expect(document.activeElement).toBe(dismissButton('second'))
  })

  it('moves to the composer’s input when the last message takes the dock with it', () => {
    host.snapshot = snapshotOf([A], 4)
    renderDock()

    dismiss('first')

    expect(screen.queryByRole('list', { name: 'Queued messages' })).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Message input' }))
  })

  it('leaves focus that was elsewhere where it is', () => {
    renderDock()
    const input = screen.getByRole('textbox', { name: 'Message input' })
    input.focus()

    fireEvent.click(dismissButton('second'))

    expect(screen.queryByRole('button', { name: 'Dismiss queued message: second' })).toBeNull()
    expect(document.activeElement).toBe(input)
  })
})
