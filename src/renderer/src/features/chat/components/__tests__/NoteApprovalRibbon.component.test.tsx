import type { AgentLoopInteraction } from '@shared/types/agent-loop-interaction'
import { SessionId } from '@shared/types/brand'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { AgentInteractionComposerPrompt } from '../AgentInteractionComposerPrompt'

const REASON = 'This turn read a web page, so a save needs your OK.'

function noteApproval(change: 'save' | 'remove' = 'save') {
  const text = 'Booking reference for the Lisbon flight is QX7K2P'
  return {
    interactionId: 'note-1',
    sessionId: SessionId('chat-1'),
    runId: 'run-1',
    kind: 'confirm',
    source: 'pi-ui',
    createdAt: 1,
    title: change === 'save' ? 'Save this note?' : 'Remove this note?',
    message: `${text}\n\n${REASON}`,
    purpose: 'user-input',
    note: { change, text, reason: REASON },
  } satisfies AgentLoopInteraction
}

function renderCard(change: 'save' | 'remove' = 'save') {
  const onRespond = vi.fn().mockResolvedValue(undefined)
  const interaction = noteApproval(change)
  render(<AgentInteractionComposerPrompt interactions={[interaction]} onRespond={onRespond} />)
  const responses = () => onRespond.mock.calls.map((call: unknown[]) => call[1])
  return { responses }
}

describe('the card before a note save (Memory, decision 15)', () => {
  it('shows the note and why it asks, as a decision for Memory', () => {
    renderCard()
    expect(screen.getByText('Needs decision')).toBeInTheDocument()
    expect(screen.getByText('Memory')).toBeInTheDocument()
    expect(screen.getByText('Save this note?')).toBeInTheDocument()
    expect(
      screen.getByText('“Booking reference for the Lisbon flight is QX7K2P”'),
    ).toBeInTheDocument()
    expect(screen.getByText(REASON)).toBeInTheDocument()
  })

  it.each([
    ['Don’t save', { kind: 'confirm', accepted: false }],
    ['Save note', { kind: 'confirm', accepted: true }],
  ])('answers %s', (button, response) => {
    const card = renderCard()
    fireEvent.click(screen.getByRole('button', { name: button }))
    expect(card.responses()).toEqual([response])
  })

  it('saves the text as the user edited it, and not an empty one', () => {
    const card = renderCard()
    fireEvent.click(screen.getByRole('button', { name: 'Edit…' }))
    const field = screen.getByRole('textbox', { name: 'Note text' })
    fireEvent.change(field, { target: { value: '  ' } })
    expect(screen.getByRole('button', { name: 'Save note' })).toBeDisabled()

    fireEvent.change(field, { target: { value: 'Lisbon flight booking: QX7K2P ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Done editing' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save note' }))

    expect(card.responses()).toEqual([
      { kind: 'confirm', accepted: true, noteText: 'Lisbon flight booking: QX7K2P' },
    ])
  })

  it('offers the details the save keeps with the note', () => {
    const details = 'Flight TP 1234 on 3 March.\nSeat 12A.'
    const interaction = {
      ...noteApproval(),
      note: { ...noteApproval().note, details },
    } satisfies AgentLoopInteraction
    render(<AgentInteractionComposerPrompt interactions={[interaction]} onRespond={vi.fn()} />)
    const disclosure = screen.getByText('Details').closest('details')
    expect(disclosure).not.toBeNull()
    expect(disclosure).toHaveTextContent('Flight TP 1234 on 3 March. Seat 12A.')
  })

  it('names the note a correction replaces', () => {
    const interaction = {
      ...noteApproval(),
      title: 'Update this note?',
      note: { ...noteApproval().note, replaces: ['Booking reference is QX7K2Q'] },
    } satisfies AgentLoopInteraction
    render(<AgentInteractionComposerPrompt interactions={[interaction]} onRespond={vi.fn()} />)
    expect(screen.getByText('Update this note?')).toBeInTheDocument()
    expect(screen.getByText('Replaces “Booking reference is QX7K2Q”')).toBeInTheDocument()
  })

  it('offers no edit before a removal', () => {
    const card = renderCard('remove')
    expect(screen.queryByRole('button', { name: 'Edit…' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Remove note' }))
    expect(card.responses()).toEqual([{ kind: 'confirm', accepted: true }])
  })
})
