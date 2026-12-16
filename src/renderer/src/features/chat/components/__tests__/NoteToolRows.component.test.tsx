import { SAVE_NOTE_TOOL_NAME, SEARCH_NOTES_TOOL_NAME } from '@shared/constants/memory'
import { SessionId } from '@shared/types/brand'
import type { UIMessage } from '@shared/types/chat-ui'
import type { NoteChangeState, SaveNoteToolDetails } from '@shared/types/memory'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { usePreferencesStore } from '@/features/settings/state'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'

type ToolCallPart = Extract<UIMessage['parts'][number], { type: 'tool-call' }>

const mocks = vi.hoisted(() => ({
  state: vi.fn<() => Promise<NoteChangeState>>(),
  revert:
    vi.fn<(input: { action: string }) => Promise<{ state: NoteChangeState; message?: string }>>(),
  updateSettings: vi.fn(async () => ({ ok: true as const })),
  listSessionsByIds: vi.fn(async () => [{ id: 'chat-trip', title: 'Plan the Lisbon trip' }]),
  navigate: vi.fn(),
}))

vi.mock('@tanstack/react-router', () => ({ useNavigate: () => mocks.navigate }))
vi.mock('@/shared/lib/ipc', () => ({
  api: {
    getSessionNoteChangeState: mocks.state,
    revertSessionNoteChange: mocks.revert,
    updateSettings: mocks.updateSettings,
    listSessionsByIds: mocks.listSessionsByIds,
  },
}))

import { ToolCallRouter } from '../ToolCallRouter'

const SESSION = SessionId('chat-current')

const SAVED: SaveNoteToolDetails = {
  kind: 'saved',
  scope: 'personal',
  noteId: 'n_es',
  text: 'Answers in Spanish',
  load: 'always',
}

function renderCall(name: string, details: unknown, id = 'tc-1') {
  const part: ToolCallPart = {
    type: 'tool-call',
    id,
    name,
    arguments: '{}',
    state: 'input-complete',
  }
  const toolResults = new Map([
    [
      id,
      { content: { content: [{ type: 'text', text: 'ok' }], details }, state: 'output-available' },
    ],
  ])
  return renderWithQueryClient(
    <ToolCallRouter
      part={part}
      toolResults={toolResults}
      sessionId={SESSION}
      isStreaming={false}
    />,
  )
}

/** The sign on the row's brain icon, `''` for the plain brain; the icon is hidden from readers. */
function memoryIconOf(container: HTMLElement) {
  const icon = container.querySelector('[data-memory-icon]')
  if (icon === null) return null
  expect(icon).toHaveAttribute('aria-hidden', 'true')
  return icon.getAttribute('data-memory-icon')
}

function settleSettings(explanation: (typeof DEFAULT_SETTINGS)['memoryFirstSaveExplanation']) {
  usePreferencesStore.setState({
    isLoaded: true,
    settings: { ...DEFAULT_SETTINGS, memoryFirstSaveExplanation: explanation },
  })
}

/** The row's text without what is hidden from assistive technology, spaces collapsed. */
function spokenText(element: Element | null) {
  const copy = element?.cloneNode(true)
  if (!(copy instanceof Element)) return ''
  for (const hidden of copy.querySelectorAll('[aria-hidden="true"]')) hidden.remove()
  return (copy.textContent ?? '').replace(/\s+/g, ' ').trim()
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.state.mockResolvedValue('applied')
  // A row other than the one under test already showed the explanation.
  settleSettings({ toolCallId: 'tc-earlier', dismissed: true })
})

describe('save_note rows (Memory)', () => {
  it('says what was saved, then undoes it and offers Restore', async () => {
    mocks.revert.mockImplementation(async () => {
      mocks.state.mockResolvedValue('undone')
      return { state: 'undone' }
    })
    const { container } = renderCall(SAVE_NOTE_TOOL_NAME, SAVED)

    expect(await screen.findByText('Saved to Personal notes')).toBeInTheDocument()
    expect(screen.getByText('Answers in Spanish')).toBeInTheDocument()
    expect(memoryIconOf(container)).toBe('saved')
    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Undo: Saved to Personal notes · Answers in Spanish',
      }),
    )

    expect(await screen.findByRole('button', { name: /^Restore:/ })).toBeInTheDocument()
    expect(screen.getByText('Removed')).toBeInTheDocument()
    expect(memoryIconOf(container)).toBeNull()
    expect(container.querySelector('.lucide-undo-2')).toBeInTheDocument()
    expect(mocks.revert).toHaveBeenCalledWith({
      sessionId: 'chat-current',
      toolCallId: 'tc-1',
      change: SAVED,
      action: 'undo',
    })
  })

  it('shows a correction as old → new', async () => {
    const { container } = renderCall(SAVE_NOTE_TOOL_NAME, {
      ...SAVED,
      replaced: [
        {
          id: 'n_en',
          environmentId: 'local',
          text: 'Answers in English',
          load: 'always',
          createdAt: 1,
          updatedAt: 1,
          generatedBy: 'agent',
        },
      ],
    })

    expect(await screen.findByText('Updated in Personal notes')).toBeInTheDocument()
    expect(screen.getByText('Answers in English')).toBeInTheDocument()
    expect(screen.getByText('Answers in Spanish')).toBeInTheDocument()
    expect(memoryIconOf(container)).toBe('updated')
    // What a screen reader hears: the visible separators are hidden from it.
    expect(spokenText(screen.getByText('Updated in Personal notes').parentElement)).toBe(
      'Updated in Personal notes: from Answers in English to Answers in Spanish',
    )
  })

  it('shows a removal with the brain crossed out', async () => {
    const { container } = renderCall(SAVE_NOTE_TOOL_NAME, {
      kind: 'removed',
      scope: 'personal',
      notes: [
        {
          id: 'n_en',
          environmentId: 'local',
          text: 'Answers in English',
          load: 'always',
          createdAt: 1,
          updatedAt: 1,
          generatedBy: 'agent',
        },
      ],
    })

    expect(await screen.findByText('Removed from Personal notes')).toBeInTheDocument()
    expect(memoryIconOf(container)).toBeNull()
    expect(container.querySelector('.lucide-brain-off')).toHaveAttribute('aria-hidden', 'true')
  })

  it('reads Replaced, with no Restore, when a later correction replaced the note', async () => {
    mocks.state.mockResolvedValue('replaced')
    const { container } = renderCall(SAVE_NOTE_TOOL_NAME, SAVED)

    expect(await screen.findByText('Replaced')).toBeInTheDocument()
    // The pencil of a correction, faded as the struck-out row is.
    expect(memoryIconOf(container)).toBe('updated')
    expect(container.querySelector('[data-memory-icon]')).toHaveClass('opacity-70')
    expect(screen.queryByRole('button', { name: /^Restore:/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /^Undo:/ })).toBeNull()
  })

  it('says the user approved a save, and how many secrets were removed, never which', async () => {
    renderCall(SAVE_NOTE_TOOL_NAME, {
      ...SAVED,
      text: 'Deploy key is [REDACTED_API_KEY]',
      confirmedByUser: true,
      editedByUser: true,
      removedSecrets: ['api-key'],
    })

    expect(await screen.findByText('Saved to Personal notes')).toBeInTheDocument()
    expect(screen.getByText(/edited by you/)).toBeInTheDocument()
    expect(screen.getByText(/1 secret removed/)).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: /^Undo:/ })).toBeInTheDocument()
  })

  it('shows a declined save as Not saved, with nothing to undo', async () => {
    const { container } = renderCall(SAVE_NOTE_TOOL_NAME, {
      kind: 'declined',
      change: 'save',
      scope: 'personal',
      text: 'Booking QX7K2P',
    })

    expect(await screen.findByText('Not saved')).toBeInTheDocument()
    expect(screen.getByText('Booking QX7K2P')).toBeInTheDocument()
    expect(container.querySelector('.lucide-brain-off')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Undo:/ })).toBeNull()
    expect(mocks.state).not.toHaveBeenCalled()
  })

  it('says quietly when the notes changed elsewhere instead of offering Undo', async () => {
    mocks.revert.mockImplementation(async () => {
      mocks.state.mockResolvedValue('changed')
      return { state: 'changed', message: 'This note changed since, so it was left as it is.' }
    })
    const { container } = renderCall(SAVE_NOTE_TOOL_NAME, SAVED)

    fireEvent.click(await screen.findByRole('button', { name: /^Undo:/ }))

    expect(
      await screen.findByText('This note changed since, so it was left as it is.'),
    ).toBeInTheDocument()
    expect(screen.getByText('Changed since')).toBeInTheDocument()
    expect(memoryIconOf(container)).toBe('')
    expect(screen.queryByRole('button', { name: /^Undo:/ })).toBeNull()
  })

  it('keeps the first save explanation with its row, and Turn off Memory flips Memory off', async () => {
    settleSettings(null)
    renderCall(SAVE_NOTE_TOOL_NAME, SAVED)

    await waitFor(() =>
      expect(mocks.updateSettings).toHaveBeenCalledWith({
        memoryFirstSaveExplanation: { toolCallId: 'tc-1', dismissed: false },
      }),
    )
    expect(await screen.findByText('The agent can now keep notes')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Turn off Memory' }))

    await waitFor(() =>
      expect(mocks.updateSettings).toHaveBeenLastCalledWith({
        memoryFirstSaveExplanation: { toolCallId: 'tc-1', dismissed: true },
        memoryInChats: false,
      }),
    )
    expect(usePreferencesStore.getState().settings.memoryInChats).toBe(false)
    expect(screen.queryByText('The agent can now keep notes')).toBeNull()
  })

  it('opens Settings > Memory from See my notes', async () => {
    settleSettings({ toolCallId: 'tc-1', dismissed: false })
    renderCall(SAVE_NOTE_TOOL_NAME, SAVED)

    fireEvent.click(await screen.findByRole('button', { name: 'See my notes' }))

    expect(mocks.navigate).toHaveBeenCalledWith({
      to: '/settings/$tab',
      params: { tab: 'memory' },
    })
  })
})

describe('search_notes rows (Memory)', () => {
  it('says what it searched and opens to the notes it found, with where each came from', async () => {
    renderCall(SEARCH_NOTES_TOOL_NAME, {
      kind: 'searched',
      query: 'tax spreadsheet',
      notes: [
        {
          scope: 'personal',
          noteId: 'n_tax',
          text: 'The tax spreadsheet lives in Documents/2026',
          load: 'on-demand',
          sourceSessionId: 'chat-trip',
        },
      ],
    })

    const toggle = await screen.findByRole('button', { name: /Searched notes/ })
    expect(memoryIconOf(toggle)).toBe('searched')
    expect(toggle).toHaveTextContent('Searched notes · “tax spreadsheet” · 1 found')
    fireEvent.click(toggle)

    expect(screen.getByText('The tax spreadsheet lives in Documents/2026')).toBeInTheDocument()
    expect(await screen.findByText('On demand · from “Plan the Lisbon trip”')).toBeInTheDocument()
  })
})
