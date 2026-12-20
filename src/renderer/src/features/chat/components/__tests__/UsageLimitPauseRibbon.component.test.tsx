import type { AgentLoopInteraction } from '@shared/types/agent-loop-interaction'
import { SessionId } from '@shared/types/brand'
import { act, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { useAgentLoopEventStore } from '@/features/chat/state/agent-loop-event-store'
import { COLD_IMPORT_TIMEOUT_MS } from '@/test-utils/cold-import'
import { renderInMemoryRouter } from '@/test-utils/memory-router'
import { AgentInteractionComposerPrompt } from '../AgentInteractionComposerPrompt'

const CREATED_AT = Date.UTC(2026, 11, 18, 12, 0)

function pause(
  sessionId: string,
  options: { readonly resetsAt?: number; readonly createdAt?: number } = {},
) {
  return {
    interactionId: `pause-${sessionId}`,
    sessionId: SessionId(sessionId),
    runId: `run-${sessionId}`,
    kind: 'confirm',
    source: 'pi-ui',
    createdAt: options.createdAt ?? CREATED_AT,
    title: 'OpenAI limit reached',
    message: 'Pick another model to continue on, wait for the reset, or stop the Run.',
    purpose: 'user-input',
    respondents: 'person',
    usageLimit: {
      limit: 'usage-limit-reached',
      provider: 'openai-codex',
      providerName: 'OpenAI',
      model: 'openai-codex/gpt-6',
      choices: ['anthropic/opus', 'google/gemini'],
      ...(options.resetsAt === undefined ? {} : { resetsAt: options.resetsAt }),
      providerMessage: 'You have hit your ChatGPT usage limit (plus plan).',
    },
  } satisfies AgentLoopInteraction
}

function parkInStore(interaction: AgentLoopInteraction) {
  act(() => {
    useAgentLoopEventStore.getState().applyEvent(interaction.sessionId, {
      type: 'agent_interaction_request',
      interaction,
      timestamp: interaction.createdAt,
    })
  })
}

async function renderPause(current: AgentLoopInteraction) {
  const onRespond = vi.fn().mockResolvedValue(undefined)
  await renderInMemoryRouter(
    <AgentInteractionComposerPrompt interactions={[current]} onRespond={onRespond} />,
  )
  // The card is a lazy chunk (ADR 0092): it shows once loaded.
  await screen.findByText('Waiting for you')
  return onRespond
}

// Load the lazy chunk once up front: a cold transform can outlast findByText's wait.
beforeAll(async () => {
  await import('../UsageLimitPauseRibbon')
}, COLD_IMPORT_TIMEOUT_MS)

afterEach(() => {
  for (const sessionId of useAgentLoopEventStore.getState().sessionsById.keys()) {
    useAgentLoopEventStore.getState().clearSession(sessionId)
  }
})

describe('UsageLimitPauseRibbon (ADR 0092)', () => {
  it('preselects no model and enables Continue only after the person picks one', async () => {
    const onRespond = await renderPause(pause('root', { resetsAt: CREATED_AT + 60_000 }))

    const picker = screen.getByLabelText('Model to continue on')
    expect(picker).toHaveValue('')
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled()

    fireEvent.change(picker, { target: { value: 'google/gemini' } })
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))

    expect(onRespond).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'root' }), {
      kind: 'confirm',
      accepted: true,
      usageLimit: { choice: 'continue', model: 'google/gemini' },
    })
  })

  it('offers Wait for reset only when the provider named a reset time', async () => {
    const onRespond = await renderPause(pause('root'))

    expect(screen.queryByRole('button', { name: 'Wait for reset' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }))
    expect(onRespond).toHaveBeenCalledWith(expect.anything(), { kind: 'confirm', accepted: false })
  })

  it('lists every Session the same limit paused, each with its own empty picker', async () => {
    const current = pause('root', { resetsAt: CREATED_AT + 60_000 })
    parkInStore(current)
    parkInStore(pause('second', { resetsAt: CREATED_AT + 60_000, createdAt: CREATED_AT + 1 }))
    const onRespond = await renderPause(current)

    expect(screen.getByText(/OpenAI limit reached, resets .+: 2 Sessions waiting/)).toBeVisible()
    const rows = within(
      screen.getByRole('list', { name: 'Sessions waiting on this limit' }),
    ).getAllByRole('listitem')
    expect(rows).toHaveLength(2)
    for (const row of rows) {
      expect(within(row).getByLabelText('Model to continue on')).toHaveValue('')
      expect(within(row).getByRole('button', { name: 'Continue' })).toBeDisabled()
    }

    fireEvent.click(screen.getByRole('button', { name: 'Wait for reset for all' }))
    await vi.waitFor(() => expect(onRespond).toHaveBeenCalledTimes(2))
    expect(onRespond.mock.calls.map(([interaction]) => interaction.sessionId)).toEqual([
      'root',
      'second',
    ])
    expect(
      onRespond.mock.calls.every(
        ([, response]) => response.usageLimit?.choice === 'wait-for-reset',
      ),
    ).toBe(true)

    // Answered: nothing on the card takes a second answer while its requests leave.
    await act(async () => {
      await Promise.all(onRespond.mock.results.map((result) => result.value))
    })
    expect(screen.getByRole('button', { name: 'Stop all' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Wait for reset for all' })).toBeDisabled()
    for (const row of rows) {
      expect(within(row).getByRole('button', { name: 'Stop' })).toBeDisabled()
      expect(within(row).getByRole('button', { name: 'Wait for reset' })).toBeDisabled()
    }
  })

  it('names a failed answer for all and lets the person answer again', async () => {
    const current = pause('root')
    parkInStore(current)
    parkInStore(pause('second', { createdAt: CREATED_AT + 1 }))
    const onRespond = await renderPause(current)
    onRespond.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('Not pending'))

    fireEvent.click(screen.getByRole('button', { name: 'Stop all' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Not pending')
    expect(screen.getByRole('button', { name: 'Stop all' })).toBeEnabled()
    const rows = within(
      screen.getByRole('list', { name: 'Sessions waiting on this limit' }),
    ).getAllByRole('listitem')
    for (const row of rows) {
      expect(within(row).getByRole('button', { name: 'Stop' })).toBeEnabled()
    }
  })
})
