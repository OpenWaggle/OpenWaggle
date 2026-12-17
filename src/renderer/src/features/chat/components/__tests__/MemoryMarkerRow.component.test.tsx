import { fireEvent, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  listSessionsByIds: vi.fn(async () => [{ id: 'chat-trip', title: 'Plan the Lisbon trip' }]),
}))

vi.mock('@tanstack/react-router', () => ({ useNavigate: () => mocks.navigate }))
vi.mock('@/shared/lib/ipc', () => ({ api: { listSessionsByIds: mocks.listSessionsByIds } }))

import { MemoryMarkerRow } from '../MemoryMarkerRow'

beforeEach(() => vi.clearAllMocks())

/** The sign on the row's brain icon, `''` for the plain brain; the icon is hidden from readers. */
function memoryIconOf(container: HTMLElement) {
  const icon = container.querySelector('[data-memory-icon]')
  expect(icon).toHaveAttribute('aria-hidden', 'true')
  return icon?.getAttribute('data-memory-icon')
}

describe('MemoryMarkerRow (Memory)', () => {
  it('opens the notes the Chat started with, and says how many went over the limit', () => {
    const { container } = renderWithQueryClient(
      <MemoryMarkerRow
        marker={{
          kind: 'loaded',
          notes: [
            { scope: 'personal', noteId: 'n_1', text: 'Answers in Spanish' },
            { scope: 'personal', noteId: 'n_2', text: 'Uses metric units' },
          ],
          sets: [{ scope: 'personal', loaded: 2, overLimit: 1 }],
        }}
      />,
    )

    const toggle = screen.getByRole('button', {
      name: /2 Personal notes loaded · 1 over the limit/,
    })
    expect(screen.queryByText('Answers in Spanish')).toBeNull()
    expect(memoryIconOf(container)).toBe('loaded')
    fireEvent.click(toggle)

    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('Answers in Spanish')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Open Memory settings' }))
    expect(mocks.navigate).toHaveBeenCalledWith({
      to: '/settings/$tab',
      params: { tab: 'memory' },
    })
  })

  it('opens the divider to the note another Chat added, named by that Chat', async () => {
    const { container } = renderWithQueryClient(
      <MemoryMarkerRow
        marker={{
          kind: 'changed',
          updates: [
            {
              kind: 'notes-changed',
              updateId: 'u1',
              added: [
                {
                  scope: 'personal',
                  noteId: 'n_metric',
                  text: 'Uses metric units',
                  origin: { kind: 'session', sessionId: 'chat-trip' },
                },
              ],
              changed: [],
              removed: [],
              counts: { added: 1, changed: 0, removed: 0 },
            },
          ],
        }}
      />,
    )

    // The plain brain: notes changed, without saying how.
    expect(memoryIconOf(container)).toBe('')
    fireEvent.click(screen.getByRole('button', { name: /Notes changed in another Chat · 1 added/ }))

    expect(screen.getByText('Uses metric units')).toBeInTheDocument()
    expect(await screen.findByText('From “Plan the Lisbon trip”')).toBeInTheDocument()
  })

  it('warns above the reply when Memory was unavailable, with the way to its settings', () => {
    const { container } = renderWithQueryClient(
      <MemoryMarkerRow
        marker={{
          kind: 'unavailable',
          reason: 'The notes folder ~/Obsidian/Notes can’t be read.',
          openingKept: false,
        }}
      />,
    )

    expect(screen.getByRole('status')).toHaveTextContent(
      'Notes weren’t loaded for this message. The notes folder ~/Obsidian/Notes can’t be read.',
    )
    expect(memoryIconOf(container)).toBe('unavailable')
    expect(container.querySelector('[data-memory-icon]')).toHaveClass('text-warning')
    fireEvent.click(screen.getByRole('button', { name: 'Open Memory settings' }))
    expect(mocks.navigate).toHaveBeenCalledOnce()
  })
})
