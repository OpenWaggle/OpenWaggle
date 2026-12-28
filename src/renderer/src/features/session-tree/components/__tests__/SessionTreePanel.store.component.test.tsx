import { SessionBranchId, SessionId, SessionNodeId } from '@shared/types/brand'
import type { SessionBranch, SessionWorkspace } from '@shared/types/session'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { beginBranchArchive, beginBranchRename, useSessionStore } from '@/features/sessions/state'
import { usePreferencesStore } from '@/features/settings/state'
import { node, treeUiState } from '../../lib/__tests__/session-tree-test-fixtures'

/*
 * The real Session store and controller: only the preload and the router are replaced. The panel
 * tests beside this one mock the controller, so they cannot see which Session's tree it reads.
 */
const ipc = vi.hoisted(() => ({
  getPiTreeFilterMode: vi.fn(),
  getSessionWorkspace: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    getPiTreeFilterMode: ipc.getPiTreeFilterMode,
    getSessionWorkspace: ipc.getSessionWorkspace,
  }),
}))

vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }))

import { SessionTreePanel } from '../SessionTreePanel'

const SESSION_A = 'session-a'
const SESSION_B = 'session-b'
const ROOT_NODE = node({ id: 'root', depth: 0, order: 1 })
const CHILD_NODE = node({ id: 'child', parentId: 'root', depth: 1, order: 2 })

function workspace(sessionId: string) {
  const id = SessionId(sessionId)
  return {
    tree: {
      session: { id, title: sessionId, projectPath: '/repo', createdAt: 1, updatedAt: 2 },
      nodes: [ROOT_NODE, CHILD_NODE],
      branches: [
        {
          id: SessionBranchId('main'),
          sessionId: id,
          sourceNodeId: null,
          headNodeId: CHILD_NODE.id,
          name: 'main',
          isMain: true,
          createdAt: 1,
          updatedAt: 2,
        },
      ],
      branchStates: [],
      uiState: treeUiState({ expandedNodeIds: ['root'], expandedNodeIdsTouched: true }),
    },
    activeBranchId: SessionBranchId('main'),
    activeNodeId: CHILD_NODE.id,
    transcriptPath: [
      { node: ROOT_NODE, isActive: true },
      { node: CHILD_NODE, isActive: true },
    ],
  } satisfies SessionWorkspace
}

const initialSessions = useSessionStore.getInitialState()
const initialPreferences = usePreferencesStore.getInitialState()

beforeEach(() => {
  vi.clearAllMocks()
  ipc.getPiTreeFilterMode.mockResolvedValue('default')
  usePreferencesStore.setState({ settings: { ...DEFAULT_SETTINGS, projectPath: '/repo' } })
})

afterEach(() => {
  useSessionStore.setState(initialSessions, true)
  usePreferencesStore.setState(initialPreferences, true)
})

function treeRows() {
  return screen.queryByRole('button', { name: 'Collapse tree node' })
}

describe('SessionTreePanel with the Session store (issue 547)', () => {
  it("never paints the previous Session's tree while the routed Session's is read", () => {
    // A Session switch leaves the shown workspace in place until the new Session's read lands.
    useSessionStore.setState({ activeWorkspace: workspace(SESSION_A) })
    render(<SessionTreePanel sessionId={SESSION_B} onClose={vi.fn()} />)

    expect(screen.getByRole('status', { name: 'Loading Session Tree' })).toBeInTheDocument()
    expect(treeRows()).toBeNull()

    act(() => useSessionStore.setState({ activeWorkspace: workspace(SESSION_B) }))

    expect(screen.queryByRole('status', { name: 'Loading Session Tree' })).toBeNull()
    expect(treeRows()).not.toBeNull()
  })

  it("says the routed Session's tree could not be read, rather than loading forever", async () => {
    useSessionStore.setState({ activeWorkspace: workspace(SESSION_A) })
    ipc.getSessionWorkspace.mockRejectedValue(new Error('Host unavailable'))
    render(<SessionTreePanel sessionId={SESSION_B} onClose={vi.fn()} />)

    await act(() => useSessionStore.getState().showSessionWorkspace(SessionId(SESSION_B)))

    expect(screen.getByRole('alert')).toHaveTextContent('Could not load the Session Tree.')
    expect(screen.getByRole('alert')).toHaveTextContent('Host unavailable')
    expect(screen.queryByRole('status', { name: 'Loading Session Tree' })).toBeNull()
    expect(treeRows()).toBeNull()

    ipc.getSessionWorkspace.mockResolvedValue(workspace(SESSION_B))
    fireEvent.click(screen.getByRole('button', { name: 'Retry Session Tree' }))

    await waitFor(() => expect(treeRows()).not.toBeNull())
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('retries a failed read with the node the route selected', async () => {
    const selection = { nodeId: SessionNodeId('child') }
    ipc.getSessionWorkspace.mockRejectedValueOnce(new Error('Host unavailable'))
    render(<SessionTreePanel sessionId={SESSION_B} onClose={vi.fn()} />)
    await act(() =>
      useSessionStore.getState().showSessionWorkspace(SessionId(SESSION_B), selection),
    )

    ipc.getSessionWorkspace.mockResolvedValue(workspace(SESSION_B))
    fireEvent.click(screen.getByRole('button', { name: 'Retry Session Tree' }))

    await waitFor(() => expect(treeRows()).not.toBeNull())
    expect(ipc.getSessionWorkspace).toHaveBeenLastCalledWith(
      SessionId(SESSION_B),
      selection,
      expect.anything(),
    )
  })

  it('recovers from a failed read when a Host event refreshes the tree', async () => {
    ipc.getSessionWorkspace.mockRejectedValueOnce(new Error('Host unavailable'))
    render(<SessionTreePanel sessionId={SESSION_B} onClose={vi.fn()} />)
    await act(() => useSessionStore.getState().showSessionWorkspace(SessionId(SESSION_B)))
    expect(screen.getByRole('alert')).toBeInTheDocument()

    ipc.getSessionWorkspace.mockResolvedValue(workspace(SESSION_B))
    await act(() => useSessionStore.getState().refreshSessionTree(SessionId(SESSION_B)))

    expect(screen.queryByRole('alert')).toBeNull()
    expect(treeRows()).not.toBeNull()
  })

  it("keeps showing a Session's tree when a read of another Session fails", async () => {
    useSessionStore.setState({ activeWorkspace: workspace(SESSION_B) })
    ipc.getSessionWorkspace.mockRejectedValue(new Error('Host unavailable'))
    render(<SessionTreePanel sessionId={SESSION_B} onClose={vi.fn()} />)

    await act(() => useSessionStore.getState().refreshSessionWorkspace(SessionId(SESSION_A)))

    expect(screen.queryByRole('alert')).toBeNull()
    expect(treeRows()).not.toBeNull()
  })
})

describe('SessionTreePanel and branch changes the Host has not settled', () => {
  const SIDE = SessionBranchId('side')

  function withSideBranch() {
    const shown = workspace(SESSION_B)
    const side: SessionBranch = {
      id: SIDE,
      sessionId: SessionId(SESSION_B),
      sourceNodeId: null,
      headNodeId: ROOT_NODE.id,
      name: 'Side',
      isMain: false,
      createdAt: 1,
      updatedAt: 2,
    }
    const tree = { ...shown.tree, branches: [...shown.tree.branches, side] }
    return { ...shown, tree } satisfies SessionWorkspace
  }

  it('names a branch and marks it archived from the click, and stops once they settle', () => {
    useSessionStore.setState({ activeWorkspace: withSideBranch() })
    render(<SessionTreePanel sessionId={SESSION_B} onClose={vi.fn()} />)
    expect(screen.getByText('Side')).toBeInTheDocument()
    expect(screen.queryByText('Archived')).toBeNull()

    let endRename = () => {}
    let endArchive = () => {}
    act(() => {
      endRename = beginBranchRename(SessionId(SESSION_B), SIDE, 'Renamed')
      endArchive = beginBranchArchive(SessionId(SESSION_B), SIDE)
    })
    expect(screen.getByText('Renamed')).toBeInTheDocument()
    expect(screen.getByText('Archived')).toBeInTheDocument()

    // Refused: the lists show what the Host kept.
    act(() => {
      endRename()
      endArchive()
    })
    expect(screen.getByText('Side')).toBeInTheDocument()
    expect(screen.queryByText('Archived')).toBeNull()
  })
})
