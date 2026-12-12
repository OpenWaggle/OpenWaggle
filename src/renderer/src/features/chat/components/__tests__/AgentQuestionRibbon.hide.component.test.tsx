import type { AgentLoopInteraction } from '@shared/types/agent-loop-interaction'
import { SessionId } from '@shared/types/brand'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ChatSurfaceSizeContext } from '@/shared/hooks/useChatSurfaceSize'
import { AgentInteractionComposerPrompt } from '../AgentInteractionComposerPrompt'

/*
 * Hide swapped the question, field and all, for its line, so what the user had typed or chosen was
 * gone when they pressed Answer again.
 */
const TITLE = 'Describe the change'

function question(id: string) {
  return { interactionId: id, sessionId: SessionId('session-1'), runId: 'run-1', createdAt: 1 }
}

const QUESTIONS = {
  editor: {
    ...question('q-editor'),
    source: 'pi-ui',
    kind: 'editor',
    title: TITLE,
    prefill: 'Draft',
  } satisfies AgentLoopInteraction,
  input: {
    ...question('q-input'),
    source: 'pi-ui',
    kind: 'input',
    title: TITLE,
  } satisfies AgentLoopInteraction,
  select: {
    ...question('q-select'),
    source: 'pi-ui',
    kind: 'select',
    title: TITLE,
    choices: ['a', 'b'],
  } satisfies AgentLoopInteraction,
}

function renderShort(
  interaction: AgentLoopInteraction,
  onRespond = vi.fn().mockResolvedValue(undefined),
) {
  render(
    <ChatSurfaceSizeContext value={{ narrow: true, short: true }}>
      <AgentInteractionComposerPrompt interactions={[interaction]} onRespond={onRespond} />
    </ChatSurfaceSizeContext>,
  )
  return onRespond
}

function hideAndAnswer() {
  fireEvent.click(screen.getByRole('button', { name: 'Hide question' }))
  fireEvent.click(screen.getByRole('button', { name: 'Answer' }))
}

describe('a question folded and opened again', () => {
  it.each([['editor'], ['input']] as const)('keeps the text typed in its %s', (kind) => {
    renderShort(QUESTIONS[kind])
    fireEvent.change(screen.getByRole('textbox', { name: TITLE }), {
      target: { value: 'My answer' },
    })

    hideAndAnswer()

    expect(screen.getByRole('textbox', { name: TITLE })).toHaveValue('My answer')
  })

  it('keeps the choice picked, and submits it', () => {
    const onRespond = renderShort(QUESTIONS.select)
    fireEvent.change(screen.getByRole('combobox', { name: TITLE }), { target: { value: 'b' } })

    hideAndAnswer()
    fireEvent.click(screen.getByRole('button', { name: `Select for ${TITLE}` }))

    expect(onRespond).toHaveBeenCalledWith(expect.objectContaining({ interactionId: 'q-select' }), {
      kind: 'select',
      selected: 'b',
    })
  })
})
