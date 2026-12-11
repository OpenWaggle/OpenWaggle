import type { SessionFollowUpQueueSnapshot } from '@/features/chat/hooks'
import type { AgentLoopInteraction } from '@shared/types/agent-loop-interaction'
import { act, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useComposerStore, useQueuedMessageEditStore } from '@/features/composer/state'
import { place, queued, renderShortDock, SESSION } from './request-and-queue-dock.test-support'
import { nextFrame } from '@/test-utils/next-frame'

const queueMock = vi.hoisted(() => {
  const mock: { snapshot: SessionFollowUpQueueSnapshot } = {
    snapshot: { state: 'running', revision: 1, activeRunId: null, items: [], waitingOnEdit: false },
  }
  return mock
})

vi.mock('@/features/chat/hooks/useSessionFollowUpQueue', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useSessionFollowUpQueue: () => ({
    snapshot: queueMock.snapshot,
    error: null,
    refresh: vi.fn(),
    beginEdit: vi.fn(),
    withdraw: vi.fn(),
  }),
}))

const QUESTION = {
  interactionId: 'select-1',
  sessionId: SESSION,
  runId: 'run-1',
  kind: 'select',
  source: 'pi-ui',
  createdAt: 1,
  title: 'Which way should the refactor go?',
  choices: ['main', 'release'],
} satisfies AgentLoopInteraction

beforeEach(() => {
  useComposerStore.setState(useComposerStore.getInitialState())
  useQueuedMessageEditStore.setState({ edits: {} })
  queueMock.snapshot = {
    state: 'running',
    revision: 1,
    activeRunId: 'run-1',
    items: [queued('first'), queued('second')],
    waitingOnEdit: false,
  }
})

afterEach(() => {
  vi.restoreAllMocks()
})

// A question starts at its top whenever it is open, so nothing started it again as the queue below
// it opened in a chat narrow but not short: the dock, kept at its end, showed the queue, and the
// question's heading and decisions went over the dock's top at 320 x 568.
it('starts an opened question at its top again once the queue below it opens, scrolled or not', async () => {
  const scrolled = renderShortDock(QUESTION)
  fireEvent.click(screen.getByRole('button', { name: 'Show queued messages' }))
  scrolled.rerender(false)
  fireEvent.click(screen.getByRole('button', { name: 'Hide queued messages' }))
  await nextFrame()
  expect(scrolled()).toBe(0)
  fireEvent.wheel(screen.getByTestId('dock'))

  fireEvent.click(screen.getByRole('button', { name: 'Show queued messages' }))
  const question = document.querySelector('[data-question-ribbon]')
  const title = document.querySelector('[data-docked-card-title]')
  const queue = screen.getByTestId('dock').firstElementChild?.lastElementChild
  if (!question || !title || !queue) throw new Error('no opened question or queue')
  place(question, -200, 100)
  place(title, -190, 20)
  place(queue, -100, 300)
  await act(() => Promise.resolve())
  await nextFrame()

  expect(scrolled()).toBe(-200)
})
