import { SupportedModelId } from '@shared/types/brand'
import type { ProviderInfo } from '@shared/types/llm'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { act, renderHook } from '@testing-library/react'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useProviderStore } from '@/features/providers/state'
import { useSessionStore } from '@/features/sessions/state'
import { useBranchSummaryStore } from '../../state/branch-summary-store'
import { useChatStore } from '../../state/chat-store'
import { useBranchSummaryWorkflow } from '../useBranchSummaryWorkflow'
import {
  ACTIVE_NODE_ID,
  MAIN_BRANCH_ID,
  SESSION_ID,
  SOURCE_NODE_ID,
  SUMMARY_BRANCH_ID,
  workspace,
} from './branch-summary-workflow-fixtures'

const ipc = vi.hoisted(() => ({
  navigateSessionTree: vi.fn(),
  getSettings: vi.fn(),
  getProviderModels: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(ipc),
}))

const MODEL = SupportedModelId('openai/gpt-5.5')

function openai(available: boolean) {
  return fromPartial<ProviderInfo>({
    provider: 'openai',
    displayName: 'OpenAI',
    auth: { configured: available },
    models: available ? [fromPartial({ id: MODEL, name: 'GPT-5.5', available: true })] : [],
  })
}

// #603: the window's catalog can show a provider signed out that Pi signed in since.
describe("a branch summary on a model the window's catalog shows signed out", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    ipc.navigateSessionTree.mockResolvedValue({ cancelled: false })
    ipc.getSettings.mockResolvedValue(DEFAULT_SETTINGS)
    useProviderStore.setState({ providerModels: [openai(false)], catalogHydrated: true })
    useChatStore.setState({ activeSessionId: SESSION_ID })
    useSessionStore.setState({
      activeWorkspace: workspace({ branchId: SUMMARY_BRANCH_ID, nodeId: ACTIVE_NODE_ID }),
      draftBranch: { sessionId: SESSION_ID, sourceNodeId: SOURCE_NODE_ID },
    })
    useBranchSummaryStore.getState().openPrompt({
      sessionId: SESSION_ID,
      projectPath: '/repo',
      sourceNodeId: SOURCE_NODE_ID,
      restoreSelection: { branchId: MAIN_BRANCH_ID, nodeId: ACTIVE_NODE_ID },
      previousComposerText: '',
      draftComposerText: 'draft branch prompt',
    })
  })

  function summarize() {
    const { result } = renderHook(() =>
      useBranchSummaryWorkflow({
        activeSessionId: SESSION_ID,
        activeWorkspace: workspace({ branchId: MAIN_BRANCH_ID, nodeId: ACTIVE_NODE_ID }),
        clearDraftBranchForSession: vi.fn(),
        loadSessions: vi.fn().mockResolvedValue(undefined),
        model: MODEL,
        navigate: vi.fn(),
        projectPath: '/repo',
        refreshSession: vi.fn().mockResolvedValue(undefined),
        refreshSessionWorkspace: vi.fn().mockResolvedValue(undefined),
        showToast: vi.fn(),
      }),
    )
    return act(() => result.current.materializeBranchSummary())
  }

  it('reads the catalog again and summarizes once it lists the model', async () => {
    ipc.getProviderModels.mockResolvedValue([openai(true)])

    await summarize()

    expect(ipc.getProviderModels).toHaveBeenCalledTimes(1)
    expect(ipc.navigateSessionTree).toHaveBeenCalledWith(SESSION_ID, MODEL, SOURCE_NODE_ID, {
      summarize: true,
    })
  })

  it('does not summarize when the catalog read again still lacks the model', async () => {
    ipc.getProviderModels.mockResolvedValue([openai(false)])

    await summarize()

    expect(ipc.getProviderModels).toHaveBeenCalledTimes(1)
    expect(ipc.navigateSessionTree).not.toHaveBeenCalled()
  })
})
