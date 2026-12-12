// @vitest-environment jsdom

import { SessionId, SupportedModelId } from '@shared/types/brand'
import type { UIMessage } from '@shared/types/chat-ui'
import type { SessionDetail } from '@shared/types/session'
import { fromPartial } from '@total-typescript/shoehorn'
import { classifyErrorMessage } from '@shared/types/errors'
import { userFacingErrorText } from '@shared/utils/user-facing-error'
import { act, fireEvent, render, renderHook, screen, within } from '@testing-library/react'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSessionStore } from '@/features/sessions/state'
import { useWaggleStore } from '@/features/waggle/state'
import { ChatErrorDisplay } from '../../components/ChatErrorDisplay'
import { clearLastAgentErrorInfo, setLastAgentErrorInfo } from '../../lib/agent-error-store'
import { type TranscriptSectionParams, useTranscriptSection } from '../useTranscriptSection'

const copyToClipboard = vi.hoisted(() => vi.fn())

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    copyToClipboard,
    getHomeDirectory: () => '/Users/qa',
  }),
}))

/*
 * A failed turn's error card came from page state that only the window watching the Run had: a
 * Session switch, a reload, a pop-out or its return mounted the Session again with no card and
 * no Retry. The failure is on the transcript (the failed reply's `metadata.error`), so the card
 * is built from that when no Run error is live.
 */

const SESSION_ID = SessionId('session-failed')
const FAILURE = 'Provider is temporarily unavailable'

function message(
  id: string,
  role: 'user' | 'assistant',
  content: string,
  extra: { readonly createdAt?: number; readonly metadata?: UIMessage['metadata'] } = {},
) {
  return {
    id,
    role,
    parts: [{ type: 'text', content }],
    createdAt: new Date(extra.createdAt ?? 1),
    ...(extra.metadata === undefined ? {} : { metadata: extra.metadata }),
  } satisfies UIMessage
}

const prompt = message('user-1', 'user', 'Summarize the repo')
const failedReply = message('assistant-1', 'assistant', 'Partial ans', {
  createdAt: 2,
  metadata: { error: FAILURE },
})

function detail(messages: readonly UIMessage[], extra: Partial<SessionDetail> = {}) {
  return fromPartial<SessionDetail>({
    id: SESSION_ID,
    projectPath: '/tmp/project',
    messages: messages.map((entry) => fromPartial({ id: entry.id })),
    ...extra,
  })
}

function params(messages: UIMessage[], overrides: Partial<TranscriptSectionParams> = {}) {
  return fromPartial<TranscriptSectionParams>({
    messages,
    customMessages: [],
    interactionEvents: [],
    isLoading: false,
    isSteering: false,
    error: undefined,
    activeSessionId: SESSION_ID,
    activeSession: detail(messages),
    model: SupportedModelId('openai/gpt-5'),
    phase: { current: null, completed: [], totalElapsedMs: 0, reset: vi.fn() },
    handleSendText: vi.fn(),
    ...overrides,
  })
}

function mount(messages: UIMessage[], overrides: Partial<TranscriptSectionParams> = {}) {
  return renderHook((props: TranscriptSectionParams) => useTranscriptSection(props), {
    initialProps: params(messages, overrides),
  })
}

function errorRow(result: { readonly current: ReturnType<typeof useTranscriptSection> }) {
  const row = result.current.chatRows.find((candidate) => candidate.type === 'error')
  return row?.type === 'error' ? row : undefined
}

/** The card ChatErrorDisplay renders: an error row it does not hide as dismissed. */
function shownCard(result: { readonly current: ReturnType<typeof useTranscriptSection> }) {
  const row = errorRow(result)
  return row && row.dismissedError !== row.error.message ? row : undefined
}

beforeAll(async () => {
  // The card's code loads the first time a window shows a failure; once loaded, every later mount
  // shows its card on the first render. `the card before its code has loaded` covers the wait.
  const { result } = mount([prompt, failedReply])
  await vi.waitFor(() => expect(errorRow(result)).toBeDefined())
})

beforeEach(() => {
  localStorage.clear()
  // Every window reads storage again when another clears it.
  window.dispatchEvent(new StorageEvent('storage', { key: null }))
  useSessionStore.setState({ ...useSessionStore.getInitialState(), activeWorkspace: null })
  useWaggleStore.setState(useWaggleStore.getInitialState())
})

describe('a failed turn shown again', () => {
  it('shows the error card with Retry when the Session is mounted again after its failure', () => {
    const { result } = mount([prompt, failedReply])

    const card = shownCard(result)
    expect(card?.error.message).toBe(FAILURE)
    expect(card?.lastUserMessage).toBe('Summarize the repo')
    expect(card?.sessionId).toBe(SESSION_ID)
  })

  it('keeps the same card object across renders, so its row does not change identity', () => {
    const { result, rerender } = mount([prompt, failedReply])
    const first = errorRow(result)?.error
    expect(first).toBeDefined()

    rerender(params([prompt, failedReply]))

    expect(errorRow(result)?.error).toBe(first)
  })

  it('shows no card when a later turn answered after the failure', () => {
    const { result } = mount([
      prompt,
      failedReply,
      message('user-2', 'user', 'Try again'),
      message('assistant-2', 'assistant', 'Done', { createdAt: 4 }),
    ])

    expect(errorRow(result)).toBeUndefined()
  })

  it('shows no card while a Run is working or the transcript is still loading', () => {
    expect(errorRow(mount([prompt, failedReply], { isLoading: true }).result)).toBeUndefined()
    expect(errorRow(mount([prompt, failedReply], { activeSession: null }).result)).toBeUndefined()
    expect(
      errorRow(
        mount([prompt, failedReply], {
          activeSession: detail([prompt, failedReply], { id: SessionId('another-session') }),
        }).result,
      ),
    ).toBeUndefined()
  })

  it('leaves a failed Waggle response to its own row', () => {
    const waggleReply = message('assistant-1', 'assistant', 'Partial', {
      createdAt: 2,
      metadata: { error: FAILURE },
    })
    const waggleMeta = {
      agentIndex: 0,
      agentLabel: 'Architect',
      agentColor: 'blue',
      turnNumber: 0,
      collaborationId: 'collab-1',
    } as const
    const session = fromPartial<SessionDetail>({
      id: SESSION_ID,
      projectPath: '/tmp/project',
      waggleConfig: fromPartial({ agents: [{ color: 'blue', label: 'Architect' }] }),
      messages: [
        fromPartial({ id: prompt.id, role: 'user' }),
        fromPartial({ id: waggleReply.id, role: 'assistant', metadata: { waggle: waggleMeta } }),
      ],
    })

    const { result } = mount([prompt, waggleReply], { activeSession: session })

    expect(errorRow(result)).toBeUndefined()
  })

  it('offers no Retry when the failed turn answered a Hive wake', () => {
    const wake = message('user-wake', 'user', 'Worker updates arrived', {
      metadata: { hiveWake: true },
    })

    const { result } = mount([prompt, message('a-0', 'assistant', 'ok'), wake, failedReply])

    expect(shownCard(result)?.error.message).toBe(FAILURE)
    expect(shownCard(result)?.lastUserMessage).toBeNull()
  })
})

describe('dismissing a failed turn', () => {
  it('keeps a dismissed card closed when the Session is mounted again', () => {
    const first = mount([prompt, failedReply])
    act(() => first.result.current.onDismissError())
    expect(shownCard(first.result)).toBeUndefined()
    first.unmount()

    const again = mount([prompt, failedReply])

    expect(shownCard(again.result)).toBeUndefined()
  })

  it('keeps a live card dismissed after its Run settles on the transcript', () => {
    const live = new Error(FAILURE)
    const first = mount([prompt, failedReply], { error: live })
    act(() => first.result.current.onDismissError())
    first.unmount()

    expect(shownCard(mount([prompt, failedReply]).result)).toBeUndefined()
  })

  it('shows the card of a new failure on a later message', () => {
    vi.useFakeTimers({ now: 10 })
    const first = mount([prompt, failedReply])
    act(() => first.result.current.onDismissError())
    first.unmount()
    vi.useRealTimers()

    const laterFailure = message('assistant-2', 'assistant', 'Again partial', {
      createdAt: 20,
      metadata: { error: FAILURE },
    })
    const { result } = mount([
      prompt,
      failedReply,
      message('user-2', 'user', 'Retry'),
      laterFailure,
    ])

    expect(shownCard(result)?.lastUserMessage).toBe('Retry')
  })

  it('shows a second live failure with the text of a dismissed one', () => {
    const { result, rerender } = mount([prompt], { error: new Error(FAILURE) })
    act(() => result.current.onDismissError())
    expect(shownCard(result)).toBeUndefined()

    rerender(params([prompt], { error: new Error(FAILURE) }))

    expect(shownCard(result)?.error.message).toBe(FAILURE)
  })
})

function renderCard(result: { readonly current: ReturnType<typeof useTranscriptSection> }) {
  const row = errorRow(result)
  if (!row) throw new Error('no error row')
  return render(
    <ChatErrorDisplay
      {...row}
      onDismiss={result.current.onDismissError}
      onRetry={(content) => void result.current.onRetryText(content)}
    />,
  )
}

describe('the card shown again', () => {
  it('reads as the live card did', () => {
    // The live card reads the Host's classification of the same provider error.
    setLastAgentErrorInfo(SESSION_ID, {
      message: FAILURE,
      code: classifyErrorMessage(FAILURE).code,
    })
    const live = renderCard(mount([prompt, failedReply], { error: new Error(FAILURE) }).result)
    const liveText = live.container.textContent
    live.unmount()
    clearLastAgentErrorInfo(SESSION_ID)

    const again = renderCard(mount([prompt, failedReply]).result)

    expect(again.container.textContent).toBe(liveText)
  })

  it('sends the failed prompt again on Retry and stays closed after it', () => {
    const handleSendText = vi.fn(async () => undefined)
    const { result } = mount([prompt, failedReply], { handleSendText })
    renderCard(result)

    fireEvent.click(screen.getByRole('button', { name: /retry/i }))

    expect(handleSendText).toHaveBeenCalledWith('Summarize the repo')
    expect(shownCard(mount([prompt, failedReply]).result)).toBeUndefined()
  })
})

describe('the details of a card shown again', () => {
  const RAW =
    '503 Service Unavailable from /Users/qa/work/app: x-api-key: sk-livesecretkey1234567890'

  function detailsAndCopy(view: ReturnType<typeof render>) {
    const card = within(view.container)
    fireEvent.click(card.getByRole('button', { name: /show details/i }))
    fireEvent.click(card.getByRole('button', { name: 'Copy' }))
    const details = view.container.querySelector('pre')?.textContent ?? view.container.textContent
    return { details, copied: copyToClipboard.mock.calls.at(-1)?.[0] }
  }

  /** The live card's details and Copy, then the same after the Session is mounted again. */
  function liveAndAgain(raw: string) {
    const failed = message('assistant-9', 'assistant', 'Partial', {
      createdAt: 2,
      metadata: { error: raw },
    })
    // What the Host's failed agent_end carries for this reply: classified, redacted, home shortened.
    const classified = classifyErrorMessage(raw)
    const hostError = {
      message: userFacingErrorText(classified.message, '/Users/qa'),
      code: classified.code,
    }
    setLastAgentErrorInfo(SESSION_ID, hostError)
    const liveView = renderCard(
      mount([prompt, failed], { error: new Error(hostError.message) }).result,
    )
    const live = detailsAndCopy(liveView)
    liveView.unmount()
    clearLastAgentErrorInfo(SESSION_ID)
    return { live, again: detailsAndCopy(renderCard(mount([prompt, failed]).result)) }
  }

  it('show and copy the redacted detail the live card showed', () => {
    const { live, again } = liveAndAgain(RAW)

    expect(again).toEqual(live)
    expect(live.copied).toContain('Raw: 503 Service Unavailable from ~/work/app')
    expect(`${live.details} ${live.copied}`).not.toMatch(/sk-livesecret|\/Users\/qa/)
  })

  it('keep the live classification when the detail is cut before what decided it', () => {
    const { live, again } = liveAndAgain(`${'context '.repeat(100)}503 Service Unavailable`)

    expect(again).toEqual(live)
    expect(live.copied).toContain('Provider is temporarily unavailable')
  })
})
