import { SessionBranchId, SessionId, SessionNodeId, SupportedModelId } from '@shared/types/brand'
import type { ProviderInfo } from '@shared/types/llm'
import type { SessionBranch, SessionDetail } from '@shared/types/session'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const apiMock = vi.hoisted(() => ({
  archiveSessionBranch: vi.fn(async () => undefined),
  navigateSessionTree: vi.fn(async () => undefined),
  getSessionDetail: vi.fn<() => Promise<SessionDetail | null>>(async () => null),
  getSettings: vi.fn(async () => DEFAULT_SETTINGS),
  getProviderModels: vi.fn<() => Promise<ProviderInfo[]>>(async () => []),
}))

vi.mock('@/shared/lib/ipc', () => ({ api: apiMock }))

import { useChatStore } from '@/features/chat/state'
import { useComposerStore } from '@/features/composer/state'
import { useProviderStore } from '@/features/providers/state'
import { createSidebarBranchActions } from '../sidebar-branch-actions'

const SESSION_ID = SessionId('session-gone-model')
const GONE = SupportedModelId('router/removed-auto')
const MINI = SupportedModelId('openai/gpt-4.1-mini')

const OPENAI: ProviderInfo = fromPartial<ProviderInfo>({
  provider: 'openai',
  displayName: 'OpenAI',
  models: [fromPartial({ id: MINI, name: 'GPT 4.1 mini', provider: 'openai', available: true })],
})

function sessionAnsweredBy(model: SupportedModelId | undefined) {
  return fromPartial<SessionDetail>({
    id: SESSION_ID,
    executionModel: GONE,
    messages: model ? [fromPartial({ role: 'assistant', model })] : [],
  })
}

describe('switching the branch of a Session whose model is gone', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useChatStore.setState({ activeSession: null, activeSessionId: null })
    useProviderStore.setState({ providerModels: [OPENAI], catalogHydrated: true })
  })

  function switchBranch(session: SessionDetail, options: { readonly cached?: boolean } = {}) {
    useChatStore.setState({
      sessionById: new Map(options.cached === false ? [] : [[SESSION_ID, session]]),
    })
    apiMock.getSessionDetail.mockResolvedValue(session)
    const showToast = vi.fn()
    const actions = createSidebarBranchActions(
      fromPartial({
        activeSessionId: SESSION_ID,
        clearDraftBranchForSession: vi.fn(),
        navigate: vi.fn(),
        refreshSessionWorkspace: vi.fn(async () => undefined),
        defaultModel: MINI,
        showToast,
      }),
    )
    actions.select(
      String(SESSION_ID),
      fromPartial<SessionBranch>({
        id: SessionBranchId(`${SESSION_ID}:branch:b`),
        headNodeId: SessionNodeId('head-b'),
      }),
    )
    return showToast
  }

  it('switches, so the Host falls back to the model that answered last', async () => {
    const showToast = switchBranch(sessionAnsweredBy(MINI))

    await vi.waitFor(() => expect(apiMock.navigateSessionTree).toHaveBeenCalled())
    expect(showToast).not.toHaveBeenCalled()
  })

  it('says plainly why a Session whose Pi file cannot be used does not switch branch', async () => {
    const reason =
      "This Session's Pi session file was deleted (/p/s.jsonl). Send a message to start a new transcript before going to another branch in it."
    apiMock.navigateSessionTree.mockRejectedValueOnce(
      new Error(`Error invoking remote method 'sessions:navigate-tree': Error: ${reason}`),
    )

    const showToast = switchBranch(sessionAnsweredBy(MINI))

    await vi.waitFor(() => expect(showToast).toHaveBeenCalledWith(reason))
  })

  it('refuses when nothing the Session could fall back to has answered', async () => {
    const showToast = switchBranch(sessionAnsweredBy(undefined))

    await vi.waitFor(() =>
      expect(showToast).toHaveBeenCalledWith('Select a model before switching branches.'),
    )
    expect(apiMock.navigateSessionTree).not.toHaveBeenCalled()
  })

  it('switches a Session the chat store has not loaded, using the detail it fetched', async () => {
    const showToast = switchBranch(sessionAnsweredBy(MINI), { cached: false })

    await vi.waitFor(() => expect(apiMock.navigateSessionTree).toHaveBeenCalled())
    expect(showToast).not.toHaveBeenCalled()
  })

  // #603: the window's catalog can show a provider signed out that Pi signed in since.
  it('reads the catalog again before refusing, and switches once it lists the model', async () => {
    useProviderStore.setState({ providerModels: [], catalogHydrated: true })
    apiMock.getProviderModels.mockResolvedValue([OPENAI])

    const showToast = switchBranch(sessionAnsweredBy(MINI))

    await vi.waitFor(() => expect(apiMock.navigateSessionTree).toHaveBeenCalled())
    expect(apiMock.getProviderModels).toHaveBeenCalledTimes(1)
    expect(showToast).not.toHaveBeenCalled()
  })
})

describe('archiving the branch that is open in a Session', () => {
  const BRANCH = fromPartial<SessionBranch>({ id: SessionBranchId(`${SESSION_ID}:branch:b`) })

  function archiveOpenBranch(onSidebarPage: boolean) {
    const navigate = vi.fn()
    const showToast = vi.fn()
    const refreshAfterSessionMutation = vi.fn(async () => undefined)
    const actions = createSidebarBranchActions(
      fromPartial({
        activeBranchId: BRANCH.id,
        activeSessionId: SESSION_ID,
        navigate,
        refreshAfterSessionMutation,
        sessions: [],
        showToast,
        isOnSidebarPage: () => onSidebarPage,
      }),
    )
    actions.archive(String(SESSION_ID), BRANCH)
    return { navigate, showToast, refreshAfterSessionMutation }
  }

  function draftsOfBranch() {
    return Object.keys(useComposerStore.getState().scopedDrafts).filter((key) =>
      key.includes(String(BRANCH.id)),
    )
  }

  it.each([
    { outcome: 'archives', keepsDrafts: false },
    { outcome: 'refuses', keepsDrafts: true },
  ])('leaves it at the click; when the Host $outcome, the reader stays', async (host) => {
    const answer = Promise.withResolvers<undefined>()
    apiMock.archiveSessionBranch.mockImplementationOnce(() => answer.promise)
    const draftKey = `project:/repo:session:${String(SESSION_ID)}:branch:${String(BRANCH.id)}`
    useComposerStore.setState({
      scopedDrafts: { [draftKey]: { input: 'unsent', attachments: [] } },
    })
    const { navigate, showToast, refreshAfterSessionMutation } = archiveOpenBranch(false)

    // At the click, before the Host answers; the branch's drafts wait for it.
    expect(navigate).toHaveBeenCalledTimes(1)
    expect(draftsOfBranch()).toHaveLength(1)

    if (host.keepsDrafts) answer.reject(new Error('Branch is busy.'))
    else answer.resolve(undefined)
    await vi.waitFor(() => expect(refreshAfterSessionMutation).toHaveBeenCalledWith(SESSION_ID))

    expect(navigate).toHaveBeenCalledTimes(1)
    expect(draftsOfBranch()).toHaveLength(host.keepsDrafts ? 1 : 0)
    if (host.keepsDrafts) {
      expect(showToast).toHaveBeenCalledWith('Failed to archive branch: Branch is busy.')
    }
  })

  it('does not say the archive failed when only the read after it did', async () => {
    const { showToast, refreshAfterSessionMutation } = archiveOpenBranch(false)
    refreshAfterSessionMutation.mockRejectedValue(new Error('No connection.'))

    await vi.waitFor(() =>
      expect(showToast).toHaveBeenCalledWith('Failed to refresh sessions: No connection.'),
    )
    expect(showToast).toHaveBeenCalledTimes(1)
  })

  it('returns the reader to the Session on its main branch', async () => {
    const { navigate } = archiveOpenBranch(false)

    await vi.waitFor(() =>
      expect(navigate).toHaveBeenCalledWith(
        expect.objectContaining({ params: { sessionId: String(SESSION_ID) } }),
      ),
    )
  })

  it('leaves a reader on a Sidebar page where they are (ADR 0093)', async () => {
    const { navigate } = archiveOpenBranch(true)

    await vi.waitFor(() => expect(apiMock.archiveSessionBranch).toHaveBeenCalled())
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(navigate).not.toHaveBeenCalled()
  })
})
