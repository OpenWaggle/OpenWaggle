import { match } from '@diegogbrisa/ts-match'
import { SessionBranchId, SessionId, SessionNodeId } from '@shared/types/brand'
import type { SessionWorkspace, SessionWorkspaceSelection } from '@shared/types/session'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSessionStore } from '../session-store'
import { SESSION_TREE_READ_GRACE_MS } from '../session-workspace-reads'

/*
 * Issue 547: the sequences a Session view goes through, each event in flight or landed, end on
 * a state the view can show: the routed Session's workspace, its failure, or a read under way.
 * Never another Session's workspace, a failure the view has left, or a read nobody will land.
 *
 * Events: open (and switch, and back) is the chat route's `showSessionWorkspace`; New chat is
 * `refreshSessionWorkspace(null)`; a sidebar mutation refresh, a Host event and Retry are each
 * `refreshSessionTree`; hover is `prefetchSessionWorkspace`. Every workspace read stays in
 * flight until a `land`, `landNull` or `fail` step settles the oldest one for that Session.
 */

const pending: {
  id: string
  resolve: (w: SessionWorkspace | null) => void
  reject: (e: Error) => void
}[] = []

const mockApi = {
  getSessionWorkspace: vi.fn(
    (sessionId: SessionId) =>
      new Promise<SessionWorkspace | null>((resolve, reject) => {
        pending.push({ id: String(sessionId), resolve, reject })
      }),
  ),
  getSessionTree: vi.fn(async (sessionId: SessionId) => workspace(String(sessionId)).tree),
}

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    getSessionTree: (sessionId: SessionId) => mockApi.getSessionTree(sessionId),
    getSessionWorkspace: (sessionId: SessionId) => mockApi.getSessionWorkspace(sessionId),
  },
}))

function workspace(id: string) {
  const sessionId = SessionId(id)
  const result: SessionWorkspace = {
    tree: {
      session: { id: sessionId, title: id, projectPath: null, createdAt: 1, updatedAt: 2 },
      nodes: [],
      branches: [
        {
          id: SessionBranchId(`${id}:main`),
          sessionId,
          sourceNodeId: null,
          headNodeId: null,
          name: 'main',
          isMain: true,
          createdAt: 1,
          updatedAt: 2,
        },
      ],
      branchStates: [],
      uiState: null,
    },
    activeBranchId: null,
    activeNodeId: null,
    transcriptPath: [],
  }
  return result
}

type Step =
  | readonly ['open' | 'switch' | 'back', string]
  | readonly ['open at node', string]
  | readonly ['land' | 'land null' | 'fail', string]
  | readonly ['new chat']
  | readonly ['sidebar refresh' | 'host event' | 'retry', string]
  | readonly ['hover', string]

interface Row {
  readonly name: string
  readonly steps: readonly Step[]
  /** The Session whose workspace is shown at the end, or null. */
  readonly shown: string | null
  /** The Session with a recorded read failure at the end, or null. */
  readonly failure: string | null
  /** Whether the store's error (a toast) is set. */
  readonly error?: boolean
  /** Workspace reads per Session, prefetches included. */
  readonly reads?: Readonly<Record<string, number>>
}

const OPENING: SessionWorkspaceSelection = { branchId: null, nodeId: null }
const AT_NODE: SessionWorkspaceSelection = { branchId: null, nodeId: SessionNodeId('node') }

// prettier-ignore
const rows: readonly Row[] = [
  { name: 'open, lands', steps: [['open', 'a'], ['land', 'a']], shown: 'a', failure: null },
  { name: 'open, fails', steps: [['open', 'a'], ['fail', 'a']], shown: null, failure: 'a', error: true },
  { name: 'open, lands null', steps: [['open', 'a'], ['land null', 'a']], shown: null, failure: 'a' },
  { name: 'open, fails, Host event, lands', steps: [['open', 'a'], ['fail', 'a'], ['host event', 'a'], ['land', 'a']], shown: 'a', failure: null, reads: { a: 2 } },
  { name: 'open, fails, Retry, lands', steps: [['open', 'a'], ['fail', 'a'], ['retry', 'a'], ['land', 'a']], shown: 'a', failure: null, reads: { a: 2 } },
  { name: 'open, fails, Retry in flight', steps: [['open', 'a'], ['fail', 'a'], ['retry', 'a']], shown: null, failure: null, reads: { a: 2 } },
  { name: 'open, fails, New chat, sidebar refresh of it', steps: [['open', 'a'], ['fail', 'a'], ['new chat'], ['sidebar refresh', 'a']], shown: null, failure: null, reads: { a: 1 } },
  { name: 'open, fails, switch in flight, sidebar refresh of it, switch lands', steps: [['open', 'a'], ['fail', 'a'], ['switch', 'b'], ['sidebar refresh', 'a'], ['land', 'b']], shown: 'b', failure: null, reads: { a: 1 } },
  { name: 'open, fails, switch lands, back in flight', steps: [['open', 'a'], ['fail', 'a'], ['switch', 'b'], ['land', 'b'], ['back', 'a']], shown: 'b', failure: null, reads: { a: 2 } },
  { name: 'open in flight, New chat, back, both land', steps: [['open', 'a'], ['new chat'], ['back', 'a'], ['land', 'a'], ['land', 'a']], shown: 'a', failure: null, reads: { a: 2 } },
  { name: 'open in flight, switch in flight, back, all land', steps: [['open', 'a'], ['switch', 'b'], ['back', 'a'], ['land', 'a'], ['land', 'b'], ['land', 'a']], shown: 'a', failure: null },
  { name: 'open in flight, switch lands, the open fails', steps: [['open', 'a'], ['switch', 'b'], ['land', 'b'], ['fail', 'a']], shown: 'b', failure: null, error: false },
  { name: 'open in flight, New chat, the open fails', steps: [['open', 'a'], ['new chat'], ['fail', 'a']], shown: null, failure: null, error: false },
  { name: 'open in flight, Host event, both land', steps: [['open', 'a'], ['host event', 'a'], ['land', 'a'], ['land', 'a']], shown: 'a', failure: null, reads: { a: 2 } },
  { name: 'open, lands, sidebar refresh of another Session', steps: [['open', 'a'], ['land', 'a'], ['sidebar refresh', 'x']], shown: 'a', failure: null, reads: { a: 1, x: 0 } },
  { name: 'open, fails, hover over it', steps: [['open', 'a'], ['fail', 'a'], ['hover', 'a']], shown: null, failure: 'a', reads: { a: 1 } },
  // A prefetch that landed is followed by a refresh once the open lands, even when it read anew.
  { name: 'hover lands null, open, lands', steps: [['hover', 'a'], ['land null', 'a'], ['open', 'a'], ['land', 'a']], shown: 'a', failure: null, reads: { a: 3 } },
  { name: 'hover lands, open at a node fails, open in flight', steps: [['hover', 'a'], ['land', 'a'], ['open at node', 'a'], ['fail', 'a'], ['open', 'a']], shown: null, failure: null, reads: { a: 3 } },
]

let prefix = ''
const sessionOf = (name: string) => SessionId(`${prefix}${name}`)

function settle(name: string, outcome: 'land' | 'land null' | 'fail') {
  const index = pending.findIndex((read) => read.id === String(sessionOf(name)))
  const [read] = index < 0 ? [] : pending.splice(index, 1)
  if (!read) return
  if (outcome === 'fail') read.reject(new Error('Host unavailable'))
  else read.resolve(outcome === 'land' ? workspace(read.id) : null)
}

function run(step: Step) {
  const store = useSessionStore.getState()
  const [event, name = ''] = step
  const id = sessionOf(name)
  match(event)
    .with('open', 'switch', 'back', () => void store.showSessionWorkspace(id, OPENING))
    .with('open at node', () => void store.showSessionWorkspace(id, AT_NODE))
    .with('new chat', () => void store.refreshSessionWorkspace(null))
    .with('hover', () => store.prefetchSessionWorkspace(id))
    .with('land', 'land null', 'fail', (outcome) => settle(name, outcome))
    .with('sidebar refresh', 'host event', 'retry', () => void store.refreshSessionTree(id))
    .exhaustive()
}

const initialSessions = useSessionStore.getInitialState()

beforeEach(() => {
  vi.useFakeTimers()
  pending.length = 0
  mockApi.getSessionWorkspace.mockClear()
  mockApi.getSessionTree.mockClear()
})

afterEach(() => {
  vi.useRealTimers()
  useSessionStore.setState(initialSessions, true)
})

describe('Session view read sequences (issue 547)', () => {
  it.each(rows.map((row, index) => ({ ...row, index })))('$name', async (row) => {
    prefix = `row${String(row.index)}-`
    for (const step of row.steps) {
      run(step)
      // Settle the step's reads and outlast the tree read's grace.
      await vi.advanceTimersByTimeAsync(SESSION_TREE_READ_GRACE_MS + 1)
    }

    const state = useSessionStore.getState()
    expect(state.activeWorkspace?.tree.session.id ?? null).toBe(row.shown && sessionOf(row.shown))
    expect(state.workspaceReadFailure?.sessionId ?? null).toBe(
      row.failure && sessionOf(row.failure),
    )
    if (row.error !== undefined) expect(state.error !== null).toBe(row.error)
    for (const [name, count] of Object.entries(row.reads ?? {})) {
      const reads = mockApi.getSessionWorkspace.mock.calls.filter(([id]) => id === sessionOf(name))
      expect(reads, `workspace reads of ${name}`).toHaveLength(count)
    }
  })
})
