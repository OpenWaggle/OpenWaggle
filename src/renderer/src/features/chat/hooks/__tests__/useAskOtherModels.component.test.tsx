import {
  ParallelWaggleGroupId,
  ParallelWaggleMemberId,
  SessionId,
  SessionNodeId,
  SupportedModelId,
} from '@shared/types/brand'
import type { UIMessage } from '@shared/types/chat-ui'
import type {
  ParallelWaggleAttemptMember,
  ParallelWaggleGroupSummary,
} from '@shared/types/parallel-waggle'
import type { SessionDetail, SessionSummary } from '@shared/types/session'
import { act, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useSessionStore } from '@/features/sessions/state'
import { queryKeys } from '@/queries/query-keys'
import { renderHookWithQueryClient } from '@/test-utils/query-test-utils'
import { useChatStore } from '../../state'

const { findForkSourceNodeId } = vi.hoisted(() => ({ findForkSourceNodeId: vi.fn() }))

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    listParallelWaggleGroups: vi.fn(async () => []),
    listHeldParallelWaggleSessions: vi.fn(async () => []),
  },
}))
vi.mock('../../lib/session-copy-sources', () => ({ findForkSourceNodeId }))

import { useAskOtherModels } from '../useAskOtherModels'

const SESSION_ID = SessionId('session-1')
const NODE = SessionNodeId('node-1')
const MESSAGES: UIMessage[] = [
  { id: 'm1', role: 'user', parts: [{ type: 'text', content: 'Rename the helper.' }] },
]
const showToast = vi.fn()

function attempt(id: string, index: number) {
  return {
    id: ParallelWaggleMemberId(id),
    groupId: ParallelWaggleGroupId('group-1'),
    sessionId: SessionId(`session-${id}`),
    title: `Attempt ${id}`,
    model: SupportedModelId('anthropic/claude-opus-4'),
    thinkingLevel: 'medium',
    index,
    state: 'done',
    workspace: 'worktree',
    diff: null,
    startedAt: 1,
    durationMs: null,
    costUsd: null,
    replyExcerpt: null,
    role: 'attempt',
  } satisfies ParallelWaggleAttemptMember
}

function createGroup() {
  return {
    id: ParallelWaggleGroupId('group-1'),
    title: 'A group',
    promptExcerpt: 'A prompt.',
    projectPath: '/tmp/project',
    baseRef: 'main',
    baseCommit: 'abc1234',
    workspace: 'separate-worktrees',
    autoFuse: false,
    fusionModel: null,
    fusionThinkingLevel: 'medium',
    status: 'done',
    createdAt: 1,
    updatedAt: 2,
    members: [attempt('a1', 0), attempt('a2', 1)],
  } satisfies ParallelWaggleGroupSummary
}

function summary(overrides: Partial<SessionSummary> = {}) {
  return {
    id: SESSION_ID,
    title: 'A session',
    projectPath: '/tmp/project',
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  } satisfies SessionSummary
}

function detail(overrides: Partial<SessionDetail> = {}) {
  return {
    id: SESSION_ID,
    title: 'A session',
    projectPath: '/tmp/project',
    messages: [],
    createdAt: 1,
    updatedAt: 1,
    executionModel: SupportedModelId('anthropic/claude-sonnet-4-5'),
    ...overrides,
  } satisfies SessionDetail
}

function render(input: {
  readonly session: SessionSummary | null
  readonly detail?: SessionDetail
  readonly groups?: ParallelWaggleGroupSummary[]
  /** The Sessions a member row holds: a group's Kept or detached ones are here, in no active group. */
  readonly held?: SessionId[]
}) {
  useSessionStore.setState({
    ...useSessionStore.getInitialState(),
    sessions: input.session ? [input.session] : [],
  })
  const activeSessionId = input.session?.id ?? SESSION_ID
  useChatStore.setState({ activeSessionId })
  const hook = renderHookWithQueryClient(() =>
    useAskOtherModels({
      activeSessionId,
      activeSession: input.detail ?? detail({ id: activeSessionId }),
      activeWorkspace: null,
      messages: MESSAGES,
      model: undefined,
      showToast,
    }),
  )
  hook.client.setQueryData(queryKeys.parallelWaggleGroups, input.groups ?? [])
  hook.client.setQueryData(queryKeys.parallelWaggleHeldSessions, input.held ?? [])
  hook.rerender()
  return hook
}

describe('useAskOtherModels', () => {
  beforeEach(() => {
    showToast.mockReset()
    findForkSourceNodeId.mockReset()
  })

  it('offers the action on a root Session of a project, and on a Chat', async () => {
    const project = render({ session: summary() })
    await waitFor(() => expect(project.result.current.transcript.onAskOtherModels).toBeDefined())
    project.unmount()

    const chat = render({ session: summary({ projectPath: null, chatFolderPath: '/chats/a' }) })
    await waitFor(() => expect(chat.result.current.transcript.onAskOtherModels).toBeDefined())
  })

  it.each([
    [
      'a Hive Worker',
      summary({
        lineage: { role: 'worker', directWorkerCount: 0, activeDirectWorkerCount: 0 },
      }),
      [],
    ],
    ['an archived Session', summary({ archived: true }), []],
    ['a Session the store does not list yet', null, []],
    [
      'an Attempt of a group',
      summary({ id: SessionId('session-a1') }) /* an Attempt of the group below */,
      [createGroup()],
    ],
  ])('does not offer it on %s', async (_label, session, groups) => {
    const hook = render({ session, groups })
    expect(hook.result.current.transcript).toEqual({})
  })

  it('does not offer it on a Session a group keeps as history, which no active group lists', () => {
    const kept = render({ session: summary(), groups: [], held: [SESSION_ID] })
    expect(kept.result.current.transcript).toEqual({})
  })

  it('opens the picker for the message, with the Session’s project and its own model', async () => {
    findForkSourceNodeId.mockResolvedValue(NODE)
    const hook = render({ session: summary() })
    await waitFor(() => expect(hook.result.current.transcript.onAskOtherModels).toBeDefined())

    await act(async () => hook.result.current.transcript.onAskOtherModels?.('m1'))

    await waitFor(() => expect(hook.result.current.section.askOtherModels).toBeDefined())
    expect(hook.result.current.section.askOtherModels).toMatchObject({
      sessionId: SESSION_ID,
      messageNodeId: NODE,
      excerpt: 'Rename the helper.',
      projectPath: '/tmp/project',
      sourceModel: 'anthropic/claude-sonnet-4-5',
    })

    act(() => hook.result.current.section.askOtherModels?.onClose())
    expect(hook.result.current.section).toEqual({})
  })

  it('forgets an open picker when the Session changes, so coming back does not reopen it', async () => {
    findForkSourceNodeId.mockResolvedValue(NODE)
    const other = SessionId('session-2')
    useSessionStore.setState({
      ...useSessionStore.getInitialState(),
      sessions: [summary(), summary({ id: other })],
    })
    useChatStore.setState({ activeSessionId: SESSION_ID })
    const hook = renderHookWithQueryClient(
      (activeSessionId: SessionId) =>
        useAskOtherModels({
          activeSessionId,
          activeSession: detail({ id: activeSessionId }),
          activeWorkspace: null,
          messages: MESSAGES,
          model: undefined,
          showToast,
        }),
      { initialProps: SESSION_ID },
    )
    hook.client.setQueryData(queryKeys.parallelWaggleGroups, [])
    hook.client.setQueryData(queryKeys.parallelWaggleHeldSessions, [])
    hook.rerender(SESSION_ID)
    await waitFor(() => expect(hook.result.current.transcript.onAskOtherModels).toBeDefined())
    await act(async () => hook.result.current.transcript.onAskOtherModels?.('m1'))
    await waitFor(() => expect(hook.result.current.section.askOtherModels).toBeDefined())

    hook.rerender(other)
    expect(hook.result.current.section).toEqual({})
    hook.rerender(SESSION_ID)

    expect(hook.result.current.section).toEqual({})
  })

  it('says so, and opens nothing, when the message is not loaded yet', async () => {
    findForkSourceNodeId.mockResolvedValue(null)
    const hook = render({ session: summary() })
    await waitFor(() => expect(hook.result.current.transcript.onAskOtherModels).toBeDefined())

    await act(async () => hook.result.current.transcript.onAskOtherModels?.('m1'))

    expect(showToast).toHaveBeenCalledWith(expect.stringContaining('not available yet'))
    expect(hook.result.current.section).toEqual({})
  })
})
