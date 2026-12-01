import { SessionId } from '@shared/types/brand'
import type {
  SessionDetail,
  SessionLineageSummary,
  SessionSummary,
  SessionTree,
} from '@shared/types/session'
import { act, renderHook } from '@testing-library/react'
import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { useSessionStore } from '@/features/sessions/state'
import { renderHookWithQueryClient } from '@/test-utils/query-test-utils'

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    manageProjectActions: vi.fn(async () => ({ type: 'runs', runs: [] })),
    listHiveTreeSessionCatalogPage: vi.fn(() => new Promise(() => undefined)),
  },
}))
vi.mock('@/features/git/hooks', () => ({ useGit: () => ({ workingPath: null }) }))
vi.mock('@/features/extensions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/extensions')>()),
  useExtensionSidePanelContributions: () => ({
    error: null,
    loading: false,
    projectPaths: [],
    refetch: vi.fn(),
    registry: null,
  }),
}))

import { sessionHiveMembership, useSessionHiveMembership } from '../session-in-hive'
import { useRightPanelModel } from '../useRightPanelModel'

const initialChat = useChatStore.getState()
const initialSessions = useSessionStore.getInitialState()

afterEach(() => {
  useChatStore.setState(initialChat, true)
  useSessionStore.setState(initialSessions, true)
})

function lineage(role: SessionLineageSummary['role']) {
  return fromPartial<SessionLineageSummary>({ role, directWorkerCount: 0 })
}

function summary(id: string, role?: SessionLineageSummary['role']) {
  return fromPartial<SessionSummary>({
    id: SessionId(id),
    ...(role ? { lineage: lineage(role) } : {}),
  })
}

function reasonOf(id: string) {
  return renderHookWithQueryClient(
    () => useRightPanelModel(false).surfaces.find((surface) => surface.id === id)?.disabledReason,
  ).result.current
}

describe('sessionHiveMembership', () => {
  it.each([
    {
      name: 'no Session',
      sessionId: null,
      catalog: [],
      tree: null,
      failed: false,
      is: 'outside-hive',
    },
    {
      name: 'a Queen in the catalog',
      sessionId: 'q',
      catalog: [summary('q', 'queen')],
      tree: null,
      failed: false,
      is: 'in-hive',
    },
    {
      name: 'the catalog over the open tree',
      sessionId: 'q',
      catalog: [summary('q', 'independent')],
      tree: summary('q', 'queen'),
      failed: false,
      is: 'outside-hive',
    },
    {
      name: 'the open tree for a Session the catalog lacks',
      sessionId: 'w',
      catalog: [],
      tree: summary('w', 'worker'),
      failed: false,
      is: 'in-hive',
    },
    {
      name: "nothing yet, another Session's tree still open",
      sessionId: 'b',
      catalog: [],
      tree: summary('a', 'queen'),
      failed: false,
      is: 'unknown',
    },
    {
      name: 'nothing, after its workspace read failed',
      sessionId: 'b',
      catalog: [],
      tree: null,
      failed: true,
      is: 'outside-hive',
    },
  ] as const)('answers from $name', ({ sessionId, catalog, tree, failed, is }) => {
    expect(
      sessionHiveMembership({
        sessionId,
        catalogs: [[], catalog],
        treeSession: tree,
        readFailed: failed,
      }),
    ).toBe(is)
  })
})

describe('useSessionHiveMembership', () => {
  it('renders again only when the answer changes', () => {
    useSessionStore.setState({ sessions: [summary('q', 'queen')] })
    let renders = 0
    const { result } = renderHook(() => {
      renders += 1
      return useSessionHiveMembership('q')
    })
    expect(result.current).toBe('in-hive')

    act(() => useSessionStore.setState({ sessions: [summary('q', 'queen'), summary('x')] }))
    act(() => useSessionStore.setState({ hiveSessions: [summary('w', 'worker')] }))
    expect(renders).toBe(1)

    act(() => useSessionStore.setState({ sessions: [summary('q', 'independent')] }))
    expect(result.current).toBe('outside-hive')
    expect(renders).toBe(2)
  })
})

describe('Panel rail Session surfaces (issue 547)', () => {
  it('disables the Session Tree on a draft, whatever tree another Session left', () => {
    useSessionStore.setState({
      activeSessionTree: fromPartial<SessionTree>({ session: summary('a') }),
    })
    useChatStore.setState({ activeSessionId: null, activeSession: null })

    expect(reasonOf('session-tree')).toBe('Available after the first message')
  })

  it('enables the Session Tree for an open Session before its tree is read', () => {
    useSessionStore.setState({ activeSessionTree: null })
    useChatStore.setState({
      activeSessionId: SessionId('b'),
      activeSession: fromPartial<SessionDetail>({ id: SessionId('b') }),
    })

    expect(reasonOf('session-tree')).toBeNull()
  })

  it('enables the Hive for a Queen from its summary', () => {
    useSessionStore.setState({ sessions: [summary('q', 'queen')] })
    useChatStore.setState({ activeSessionId: SessionId('q'), activeSession: null })

    expect(reasonOf('hive')).toBeNull()
  })
})
