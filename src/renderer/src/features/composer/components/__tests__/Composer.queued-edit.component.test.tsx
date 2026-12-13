import { SessionId, SupportedModelId } from '@shared/types/brand'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SessionFollowUpQueueSnapshot } from '@/features/chat/hooks'
import { usePreferencesStore } from '@/features/settings/state'
import { ChatSurfaceSizeContext } from '@/shared/hooks/useChatSurfaceSize'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import {
  heldItem,
  openedEdit,
  queueItem,
  REVIEW_PRESET,
  resumeFrom,
  snapshotOf,
} from '../../hooks/__tests__/queued-message-edit.test-support'
import {
  setDraftActivityForTests,
  useComposerActivityStore,
} from '../../state/composer-activity-store'
import { useComposerStore } from '../../state/composer-store'
import { useQueuedMessageEditStore } from '../../state/queued-message-edit-store'
import { Composer } from '../Composer'

const queueMock = vi.hoisted(() => {
  const mock: { snapshot: SessionFollowUpQueueSnapshot } & Record<
    'saveEdit' | 'cancelEdit',
    ReturnType<typeof vi.fn>
  > = {
    snapshot: { state: 'running', revision: 1, activeRunId: null, items: [], waitingOnEdit: false },
    saveEdit: vi.fn(),
    cancelEdit: vi.fn(),
  }
  return mock
})

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    getSettings: vi.fn().mockResolvedValue({}),
    updateSettings: vi.fn().mockResolvedValue({ ok: true }),
    getProviderModels: vi.fn().mockResolvedValue([]),
    getDefaultThinkingLevel: vi.fn().mockResolvedValue('medium'),
    listWagglePresets: vi.fn().mockResolvedValue([]),
    listExtensionContributions: vi.fn().mockResolvedValue({ projectPaths: [], entries: [] }),
  }),
}))
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }))
vi.mock('@/features/sessions/hooks', () => ({ useProject: () => ({ projectPath: '/repo' }) }))
vi.mock('@/features/chat/hooks/useSessionFollowUpQueue', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/features/chat/hooks')>()
  return {
    ...actual,
    useSessionFollowUpQueue: () => ({
      snapshot: queueMock.snapshot,
      saveEdit: queueMock.saveEdit,
      cancelEdit: queueMock.cancelEdit,
      ...resumeFrom(queueMock.snapshot),
    }),
  }
})

const SESSION = SessionId('session-a')
const KEY_A = 'project:/repo:session:session-a:main'
const QUEUED = queueItem({ id: 'mine', text: 'queued text' })

function renderComposer() {
  const onSend = vi.fn()
  const onEnqueue = vi.fn()
  renderWithQueryClient(
    <Composer
      onSend={onSend}
      onEnqueue={onEnqueue}
      onCancel={vi.fn()}
      isLoading
      mode={{ queuedMessagesSessionId: SESSION }}
      onToast={vi.fn()}
    />,
  )
  return { onSend, onEnqueue }
}

function input() {
  return screen.getByRole('textbox', { name: 'Message input' })
}

describe('Composer queued-message edit mode', () => {
  beforeAll(() => {
    Range.prototype.getBoundingClientRect = () => new DOMRect()
  })

  beforeEach(() => {
    useComposerStore.setState(useComposerStore.getInitialState())
    useComposerStore.getState().switchScopedDraftContext(KEY_A)
    useQueuedMessageEditStore.setState({ edits: {} })
    useComposerActivityStore.setState({ drafts: {} })
    queueMock.snapshot = snapshotOf([QUEUED])
    queueMock.saveEdit.mockReset().mockResolvedValue(undefined)
    queueMock.cancelEdit.mockReset().mockResolvedValue(undefined)
  })

  function openEdit() {
    useComposerStore.getState().saveScopedDraft('follow-up-edit:session:session-a:stash', {
      input: 'my draft',
      attachments: [],
    })
    useComposerStore.getState().setInput('queued text')
    useQueuedMessageEditStore.getState().setEdit('session-a', {
      phase: 'editing',
      followUpId: 'mine',
      contextKey: KEY_A,
      based: openedEdit(QUEUED),
    })
  }

  it('shows the edit bar and saves on Enter instead of queueing', async () => {
    openEdit()
    const { onEnqueue, onSend } = renderComposer()

    expect(screen.getByText('Editing queued message')).toBeInTheDocument()
    expect(screen.getByTitle('Save edit')).toBeInTheDocument()
    await waitFor(() => expect(input()).toHaveTextContent('queued text'))

    fireEvent.keyDown(input(), { key: 'Enter' })

    await waitFor(() =>
      expect(queueMock.saveEdit).toHaveBeenCalledWith(
        openedEdit(QUEUED),
        expect.objectContaining({ text: 'queued text' }),
      ),
    )
    expect(onEnqueue).not.toHaveBeenCalled()
    expect(onSend).not.toHaveBeenCalled()
    await waitFor(() =>
      expect(screen.queryByText('Editing queued message')).not.toBeInTheDocument(),
    )
    expect(useComposerStore.getState().input).toBe('my draft')
  })

  it('cancels on Escape and from the edit bar', async () => {
    openEdit()
    renderComposer()

    fireEvent.keyDown(input(), { key: 'Escape' })

    await waitFor(() => expect(queueMock.cancelEdit).toHaveBeenCalledWith(openedEdit(QUEUED)))
    await waitFor(() => expect(useComposerStore.getState().input).toBe('my draft'))

    act(() => openEdit())
    fireEvent.click(screen.getByRole('button', { name: 'Cancel editing queued message' }))
    await waitFor(() => expect(queueMock.cancelEdit).toHaveBeenCalledTimes(2))
  })

  it('re-adopts a hold this user owns when it mounts without an open edit', async () => {
    useComposerStore.getState().setInput('my draft')
    queueMock.snapshot = snapshotOf([heldItem(QUEUED)])

    renderComposer()

    expect(await screen.findByText('Editing queued message')).toBeInTheDocument()
    await waitFor(() => expect(input()).toHaveTextContent('queued text'))
  })

  it('neither sends nor queues on Enter while the queued message is still opening', async () => {
    useComposerStore.getState().setInput('my draft')
    useQueuedMessageEditStore
      .getState()
      .setEdit('session-a', { phase: 'beginning', followUpId: 'mine', contextKey: KEY_A })
    const { onEnqueue, onSend } = renderComposer()

    expect(screen.getByText('Opening queued message…')).toBeInTheDocument()
    fireEvent.keyDown(input(), { key: 'Enter' })

    expect(onEnqueue).not.toHaveBeenCalled()
    expect(onSend).not.toHaveBeenCalled()
    expect(queueMock.saveEdit).not.toHaveBeenCalled()
  })

  it('does not save while an attachment is preparing', async () => {
    openEdit()
    setDraftActivityForTests(KEY_A, { preparingAttachments: 1 })
    renderComposer()
    await waitFor(() => expect(input()).toHaveTextContent('queued text'))

    expect(screen.getByTitle('Save edit')).toBeDisabled()
    fireEvent.keyDown(input(), { key: 'Enter' })

    expect(queueMock.saveEdit).not.toHaveBeenCalled()
  })

  it('is an ordinary composer with a way out when the edit belongs to another branch', async () => {
    openEdit()
    act(() => {
      useComposerStore.getState().switchScopedDraftContext('project:/repo:session:session-a:other')
    })
    renderComposer()

    expect(screen.queryByText('Editing queued message')).not.toBeInTheDocument()
    expect(screen.queryByTitle('Save edit')).not.toBeInTheDocument()
    expect(screen.getByText(/being edited in another branch/)).toBeInTheDocument()
    fireEvent.keyDown(input(), { key: 'Enter' })
    expect(queueMock.saveEdit).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Cancel editing queued message' }))
    await waitFor(() => expect(queueMock.cancelEdit).toHaveBeenCalledWith(openedEdit(QUEUED)))
    await waitFor(() =>
      expect(useComposerStore.getState().getScopedDraft(KEY_A)?.input).toBe('my draft'),
    )
  })

  it('queues an explicit Waggle instead of starting it while the queue waits on an edit', async () => {
    queueMock.snapshot = { ...snapshotOf([QUEUED]), waitingOnEdit: true }
    usePreferencesStore.setState({
      settings: { ...DEFAULT_SETTINGS, selectedModel: SupportedModelId('openai/gpt-5') },
    })
    useComposerStore.getState().setInput('review this')
    useComposerStore.getState().setSelectedWagglePreset(REVIEW_PRESET)
    const onSend = vi.fn()
    const onEnqueue = vi.fn(() => true)
    renderWithQueryClient(
      <Composer
        onSend={onSend}
        onEnqueue={onEnqueue}
        onCancel={vi.fn()}
        isLoading={false}
        mode={{ queuedMessagesSessionId: SESSION }}
        onToast={vi.fn()}
      />,
    )
    await waitFor(() => expect(input()).toHaveTextContent('review this'))

    fireEvent.keyDown(input(), { key: 'Enter' })

    await waitFor(() =>
      expect(onEnqueue).toHaveBeenCalledWith(
        expect.objectContaining({ waggle: expect.objectContaining({ presetId: 'review' }) }),
      ),
    )
    expect(onSend).not.toHaveBeenCalled()
  })

  // A row of its own above the text left a short chat's docked cards no room.
  it('puts the edit bar in the toolbar of a short chat, in place of the model controls', () => {
    openEdit()
    renderWithQueryClient(
      <ChatSurfaceSizeContext value={{ narrow: true, short: true }}>
        <Composer
          onSend={vi.fn()}
          onEnqueue={vi.fn()}
          onCancel={vi.fn()}
          isLoading
          mode={{ queuedMessagesSessionId: SESSION }}
          onToast={vi.fn()}
        />
      </ChatSurfaceSizeContext>,
    )

    const toolbar = screen.getByTestId('composer-toolbar')
    expect(within(toolbar).getByText('Editing queued message')).toBeInTheDocument()
    expect(
      within(toolbar).getByRole('button', { name: 'Cancel editing queued message' }),
    ).toBeInTheDocument()
    expect(screen.queryByTestId('composer-toolbar-actions')).not.toBeInTheDocument()
    // Never narrower than its icon and Cancel, which overlapped the voice button at 125%: the
    // status alone shrinks, and the toolbar wraps where the bar has no room.
    const bar = toolbar.querySelector('[data-qa="queued-message-edit-bar"]')
    expect(bar).toHaveClass('min-w-min')
    expect(within(toolbar).getByText('Editing queued message')).toHaveClass('contain-inline-size')
    expect(toolbar).toHaveClass('flex-wrap')
  })

  // The layout check: with a coarse pointer, Cancel's 40px hit area reached 3px above the composer,
  // over the bottom of the queue's line, beside its fold toggle.
  it('gives the edit bar pointer-coarse:min-h-touch-bar, room for the touch area of Cancel (the layout check measures it)', () => {
    openEdit()
    renderComposer()

    expect(
      screen.getByRole('button', { name: 'Cancel editing queued message' }).parentElement,
    ).toHaveClass('pointer-coarse:min-h-touch-bar')
  })

  it('is an ordinary composer when nothing is being edited', () => {
    renderComposer()

    expect(screen.queryByText('Editing queued message')).not.toBeInTheDocument()
    expect(screen.queryByTitle('Save edit')).not.toBeInTheDocument()
  })
})
