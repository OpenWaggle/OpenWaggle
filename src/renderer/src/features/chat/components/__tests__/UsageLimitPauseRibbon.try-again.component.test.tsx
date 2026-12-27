import type { AgentLoopInteraction } from '@shared/types/agent-loop-interaction'
import { SessionId } from '@shared/types/brand'
import { act, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { useAgentLoopEventStore } from '@/features/chat/state/agent-loop-event-store'
import { usePreferencesStore } from '@/features/settings/state'
import { COLD_IMPORT_TIMEOUT_MS } from '@/test-utils/cold-import'
import { renderInMemoryRouter } from '@/test-utils/memory-router'
import { AgentInteractionComposerPrompt } from '../AgentInteractionComposerPrompt'

const HOUR = 60 * 60_000
const TRY_AGAIN = { kind: 'confirm', accepted: true, usageLimit: { choice: 'try-again' } }

function pause(
  sessionId: string,
  options: {
    readonly id?: string
    readonly createdAt?: number
    readonly limit?: 'usage-limit-reached' | 'insufficient-credits'
    readonly resumesAt?: number
  } = {},
) {
  const createdAt = options.createdAt ?? Date.now()
  return {
    interactionId: options.id ?? `pause-${sessionId}`,
    sessionId: SessionId(sessionId),
    runId: `run-${sessionId}`,
    kind: 'confirm',
    source: 'pi-ui',
    createdAt,
    title: 'Anthropic limit reached',
    message:
      'Pick another model to continue on, try again now, wait for the reset, or stop the Run.',
    purpose: 'user-input',
    respondents: 'person',
    usageLimit: {
      limit: options.limit ?? 'usage-limit-reached',
      provider: 'anthropic',
      providerName: 'Anthropic',
      model: 'anthropic/claude-opus-5-5',
      choices: ['google/gemini'],
      resetsAt: createdAt + HOUR,
      ...(options.resumesAt === undefined ? {} : { resumesAt: options.resumesAt }),
    },
  } satisfies AgentLoopInteraction
}

function park(interaction: AgentLoopInteraction) {
  act(() => {
    useAgentLoopEventStore.getState().applyEvent(interaction.sessionId, {
      type: 'agent_interaction_request',
      interaction,
      timestamp: interaction.createdAt,
    })
  })
}

function settle(interaction: AgentLoopInteraction) {
  act(() => {
    useAgentLoopEventStore.getState().applyEvent(interaction.sessionId, {
      type: 'agent_interaction_resolved',
      runId: interaction.runId,
      interactionId: interaction.interactionId,
      kind: 'confirm',
      status: 'resolved',
      timestamp: interaction.createdAt + 1,
    })
  })
}

function setResumeSwitch(on: boolean) {
  act(() => {
    usePreferencesStore.setState((state) => ({
      settings: { ...state.settings, resumeAtUsageLimitReset: on },
    }))
  })
}

async function renderPause(current: AgentLoopInteraction) {
  const onRespond = vi.fn().mockResolvedValue(undefined)
  await renderInMemoryRouter(
    <AgentInteractionComposerPrompt interactions={[current]} onRespond={onRespond} />,
  )
  await screen.findByText('Waiting for you')
  return onRespond
}

function rows() {
  return within(screen.getByRole('list', { name: 'Sessions waiting on this limit' })).getAllByRole(
    'listitem',
  )
}

beforeAll(async () => {
  await import('../UsageLimitPauseRibbon')
}, COLD_IMPORT_TIMEOUT_MS)

afterEach(() => {
  vi.useRealTimers()
  setResumeSwitch(false)
  for (const sessionId of useAgentLoopEventStore.getState().sessionsById.keys()) {
    useAgentLoopEventStore.getState().clearSession(sessionId)
  }
})

describe('Try again now on the usage-limit pause (issue 735)', () => {
  it('tries the step again on the same model, on credits too', async () => {
    const onRespond = await renderPause(pause('root', { limit: 'insufficient-credits' }))

    fireEvent.click(screen.getByRole('button', { name: 'Try again now' }))

    expect(onRespond).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: 'root' }),
      TRY_AGAIN,
    )
  })

  it('tries again for all, and leaves a pause that comes back enabled', async () => {
    const current = pause('root')
    const second = pause('second', { createdAt: current.createdAt + 1 })
    park(current)
    park(second)
    const onRespond = await renderPause(current)

    fireEvent.click(screen.getByRole('button', { name: 'Try again for all' }))
    await vi.waitFor(() => expect(onRespond).toHaveBeenCalledTimes(2))
    expect(onRespond.mock.calls.map(([, response]) => response)).toEqual([TRY_AGAIN, TRY_AGAIN])
    await act(async () => {
      await Promise.all(onRespond.mock.results.map((result) => result.value))
    })
    expect(screen.getByRole('button', { name: 'Try again for all' })).toBeDisabled()

    // The second Session was refused again before this Session's request left: a new request.
    settle(second)
    park(pause('second', { id: 'pause-second-again', createdAt: current.createdAt + 2 }))

    const [, returned] = rows()
    expect(returned).toBeDefined()
    if (returned === undefined) return
    expect(within(returned).getByRole('button', { name: 'Try again now' })).toBeEnabled()
    expect(within(returned).getByRole('button', { name: 'Stop' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Try again for all' })).toBeDisabled()
  })
})

describe('the automatic resume on the usage-limit pause (issue 735)', () => {
  it('shows when the Run resumes, instead of Wait for reset, while the switch is on', async () => {
    setResumeSwitch(true)
    const resumesAt = Date.now() + 3 * 24 * HOUR
    await renderPause(pause('root', { resumesAt }))

    // Three days on, the day is named.
    expect(screen.getByText(/^Resumes at \p{L}+/u)).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Wait for reset' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Try again now' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Stop' })).toBeEnabled()
    expect(screen.getByLabelText('Model to continue on')).toBeEnabled()
  })

  it('offers Wait for reset and no resume while the switch is off', async () => {
    await renderPause(pause('root', { resumesAt: Date.now() + HOUR }))

    expect(screen.queryByText(/^Resumes at/u)).toBeNull()
    expect(screen.getByRole('button', { name: 'Wait for reset' })).toBeEnabled()

    setResumeSwitch(true)
    expect(screen.getByText(/^Resumes at/u)).toBeVisible()
  })

  it('stops naming a resume once its time passes on an open card', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    setResumeSwitch(true)
    await renderPause(pause('root', { resumesAt: Date.now() + HOUR }))
    expect(screen.getByText(/^Resumes at/u)).toBeVisible()

    act(() => {
      vi.advanceTimersByTime(HOUR + 60_000)
    })

    expect(screen.queryByText(/^Resumes at/u)).toBeNull()
    expect(screen.getByRole('button', { name: 'Wait for reset' })).toBeEnabled()
  })

  it('offers no Wait for reset for all when every Session resumes by itself', async () => {
    setResumeSwitch(true)
    const current = pause('root', { resumesAt: Date.now() + HOUR })
    const second = pause('second', { resumesAt: Date.now() + HOUR })
    park(current)
    park(second)
    await renderPause(current)

    expect(screen.getByRole('button', { name: 'Try again for all' })).toBeEnabled()
    expect(screen.queryByRole('button', { name: 'Wait for reset for all' })).toBeNull()

    setResumeSwitch(false)
    expect(screen.getByRole('button', { name: 'Wait for reset for all' })).toBeEnabled()
  })

  it('shows no resume whose time has passed', async () => {
    setResumeSwitch(true)
    await renderPause(pause('root', { resumesAt: Date.now() - 1 }))

    expect(screen.queryByText(/^Resumes at/u)).toBeNull()
    expect(screen.getByRole('button', { name: 'Wait for reset' })).toBeEnabled()
  })
})
