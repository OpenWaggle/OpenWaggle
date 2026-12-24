/**
 * The renderer's Pi and project config calls the Session Host answers (ADR 0079), made by their
 * real callers with the arguments those callers really send, including a Chat's null project and
 * the Usage & Cost drill-downs, and answered through `dispatchHostUiRequest`. A Host argument
 * schema stricter than a caller fails here, as Waggle's New Custom Preset once did.
 */
import { MessageId, SessionId, SessionNodeId } from '@shared/types/brand'
import type { SessionNode, SessionNodeKind, SessionWorkspace } from '@shared/types/session'
import type { ConfigChannel } from '../../../main/application/__tests__/host-ui-config-dispatch.test-support'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { realProject } from '../../../main/application/__tests__/host-ui-config-dispatch.test-support'

vi.mock('@/shared/lib/ipc', async (importOriginal) => {
  const { hostConfigApi } = await import('./host-config-api.test-support')
  return { ...(await importOriginal<object>()), api: hostConfigApi() }
})

import { maybeOpenBranchSummaryPrompt } from '@/features/chat/lib/branch-summary-prompt-controller'
import { useSessionTreeFilterMode } from '@/features/session-tree/hooks/useSessionTreeFilterMode'
import { AuthorizationGrantsCard } from '@/features/settings/components/sections/AuthorizationGrantsCard'
import { useTodaySpend } from '@/features/usage-cost'
import {
  useHivesLayout,
  useModelsLayout,
  useProjectsLayout,
} from '@/features/usage-cost/hooks/use-usage-cost-layout'
import { useUsageCostPageStore } from '@/features/usage-cost/state/usage-cost-page-store'
import {
  DEFAULT_USAGE_COST_PREFERENCES,
  useUsageCostPreferencesStore,
} from '@/features/usage-cost/state/usage-cost-preferences-store'
import { fetchSkillResources } from '@/queries/skills'
import { api } from '@/shared/lib/ipc'
import { hostConfigCalls, hostConfigCallsTo } from './host-config-api.test-support'

const SESSION_ID = SessionId('session-1')

/** Waits for `count` calls on `channel` and for the Host to answer each of them. */
async function answeredCalls(channel: ConfigChannel, count = 1) {
  await waitFor(() => expect(hostConfigCallsTo(channel).length).toBeGreaterThanOrEqual(count))
  const calls = hostConfigCallsTo(channel)
  for (const call of calls) await call.result
  return calls
}

function transcriptNode(id: string, parentId: string | null, kind: SessionNodeKind) {
  return {
    id: SessionNodeId(id),
    sessionId: SESSION_ID,
    parentId: parentId ? SessionNodeId(parentId) : null,
    piEntryType: 'message',
    kind,
    role: kind === 'assistant_message' ? 'assistant' : 'user',
    timestampMs: 1,
    createdOrder: 1,
    pathDepth: 1,
    message: {
      id: MessageId(id),
      role: kind === 'assistant_message' ? 'assistant' : 'user',
      parts: [{ type: 'text', text: id }],
      createdAt: 1,
    },
    contentJson: '{}',
    metadataJson: '{}',
  } satisfies SessionNode
}

/** A Session whose active branch has turns below `user-1`, so branching there asks to summarize. */
function branchedWorkspace(projectPath: string | null) {
  const nodes = [
    transcriptNode('user-1', null, 'user_message'),
    transcriptNode('assistant-1', 'user-1', 'assistant_message'),
    transcriptNode('user-2', 'assistant-1', 'user_message'),
  ]
  const workspace: SessionWorkspace = {
    tree: {
      session: {
        id: SESSION_ID,
        title: 'Session',
        projectPath,
        archived: false,
        createdAt: 1,
        updatedAt: 1,
        lastActiveNodeId: SessionNodeId('user-2'),
        lastActiveBranchId: null,
      },
      nodes,
      branches: [],
      branchStates: [],
      uiState: null,
    },
    activeBranchId: null,
    activeNodeId: SessionNodeId('user-2'),
    transcriptPath: nodes.map((node) => ({ node, isActive: true })),
  }
  return workspace
}

function queryWrapper() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return ({ children }: { readonly children: ReactNode }) =>
    createElement(QueryClientProvider, { client: queryClient }, children)
}

beforeEach(() => {
  hostConfigCalls.length = 0
})

describe.each([
  ['a Chat', async () => null],
  ['a project', async () => realProject('renderer-config-')],
])('Pi settings for %s, read and written by the renderer through the Host', (_label, pathFor) => {
  it('reads and saves the Session Tree filter', async () => {
    const projectPath = await pathFor()
    const showToast = vi.fn()
    const { result } = renderHook(() => useSessionTreeFilterMode(projectPath, showToast))

    const [read] = await answeredCalls('pi-settings:get-tree-filter-mode')
    expect(read?.args).toEqual([projectPath])
    act(() => result.current.updateFilterMode('user-only'))
    const [saved] = await answeredCalls('pi-settings:set-tree-filter-mode')

    expect(saved?.args).toEqual(['user-only', projectPath])
    expect(showToast).not.toHaveBeenCalled()
    await expect(api.getPiTreeFilterMode(projectPath)).resolves.toBe('user-only')
  })

  it('reads whether branching skips the summary prompt', async () => {
    const projectPath = await pathFor()

    maybeOpenBranchSummaryPrompt({
      sessionId: SESSION_ID,
      sourceNodeId: SessionNodeId('user-1'),
      restoreSelection: { branchId: null, nodeId: null },
      previousComposerText: '',
      draftComposerText: '',
      activeWorkspace: branchedWorkspace(projectPath),
      projectPath,
    })
    const [read] = await answeredCalls('pi-settings:get-branch-summary-skip-prompt')

    expect(read?.args).toEqual([projectPath])
    await expect(read?.result).resolves.toBe(false)
  })
})

describe("A project's AGENTS.md and saved approvals, read through the Host", () => {
  it('reads the AGENTS.md status for the Skills settings', async () => {
    const projectPath = await realProject('renderer-standards-')

    await fetchSkillResources(projectPath)
    const [read] = await answeredCalls('standards:get-status')

    expect(read?.args).toEqual([projectPath])
    await expect(read?.result).resolves.toMatchObject({ agents: 'missing' })
  })

  it('lists the saved approvals of the selected project', async () => {
    const projectPath = await realProject('renderer-grants-')

    render(createElement(AuthorizationGrantsCard, { projectPath }))
    const [read] = await answeredCalls('authorization-grants:list')

    expect(read?.args).toEqual([projectPath])
    await expect(read?.result).resolves.toEqual({ grants: [] })
  })

  it.each([
    ['the project root', (projectPath: string) => [projectPath] as const],
    ['a file in it', (projectPath: string) => [projectPath, `${projectPath}/src/a.ts`] as const],
  ])(
    'resolves the AGENTS.md chain for %s, as the preload API types it (no renderer caller)',
    async (_label, argumentsFor) => {
      const projectPath = await realProject('renderer-effective-agents-')
      const [first, second] = argumentsFor(projectPath)

      await expect(api.getEffectiveAgents(first, second)).resolves.toBeDefined()
    },
  )
})

describe('The Usage & Cost page, scanned by the Host', () => {
  afterEach(() => {
    useUsageCostPreferencesStore.setState(DEFAULT_USAGE_COST_PREFERENCES)
    useUsageCostPageStore.getState().reset()
  })

  it('reads every Usage layout over the range and origin it offers, and today’s spend', async () => {
    useUsageCostPreferencesStore.setState({ preset: 'all' })
    useUsageCostPageStore.getState().setOrigin('openwaggle')
    const { result } = renderHook(
      () => ({
        projects: useProjectsLayout(),
        models: useModelsLayout(),
        hives: useHivesLayout(),
        todaySpend: useTodaySpend(),
      }),
      { wrapper: queryWrapper() },
    )
    const layouts = await answeredCalls('usage-cost:get-layout', 3)
    await answeredCalls('usage-cost:get-view')

    expect(layouts.map((call) => call.args)).toEqual(
      expect.arrayContaining(
        (['projects', 'models', 'hives'] as const).map((layout) => [
          { preset: 'all', origin: 'openwaggle', layout },
        ]),
      ),
    )
    await waitFor(() => expect(result.current.hives.data).not.toBeNull())
    expect(result.current.projects.data?.layout).toBe('projects')
    expect(result.current.models.data?.layout).toBe('models')
    expect(
      [result.current.projects, result.current.models, result.current.hives].map(
        (layout) => layout.errorMessage,
      ),
    ).toEqual([null, null, null])
  })
})
