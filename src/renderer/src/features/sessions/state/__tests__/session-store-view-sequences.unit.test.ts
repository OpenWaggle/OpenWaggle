import { match } from '@diegogbrisa/ts-match'
import { SessionBranchId, SessionId, SessionNodeId } from '@shared/types/brand'
import type { SessionWorkspace, SessionWorkspaceSelection } from '@shared/types/session'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSessionStore } from '../session-store'
import {
  resetSessionWorkspaceReadsForTests,
  SESSION_TREE_READ_GRACE_MS,
} from '../session-workspace-reads'

/*
 * Issue 547: the sequences a Session view goes through, each event in flight or landed, end on
 * a state the view can show: the routed Session's workspace, its failure, or a read under way.
 * Never another Session's workspace, a failure the view has left, or a read nobody will land.
 *
 * Events: open (and switch, and back) is the chat route's `showSessionWorkspace`; New chat is the
 * route's `showSessionWorkspace(null)`; a sidebar mutation refresh, a Host event and Retry are
 * each `refreshSessionTree`; the shell's refresh of the chat store's Session, null on the first
 * commit after a reload, is `refreshSessionTree(null)`; a clone's refresh before the view opens
 * it is `refreshSessionWorkspace`; paging is `loadEarlierTranscript`; hover is
 * `prefetchSessionWorkspace`. Every workspace read stays in
 * flight until a `land`, `landNull` or `fail` step settles the oldest one for that Session.
 * After each step the timers run past a tree read's grace, unless the row is `held`: then only
 * a `wait` step runs them, so tree reads stay in flight across steps.
 *
 * The routed column is the Session the last open, switch or back routed to (null after New
 * chat). Every row ends with its read never superseded: once every read still in flight lands,
 * the routed Session is shown or has its failure, and with no routed Session nothing is shown.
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
    // Entries before the loaded window, so the reader can page back.
    transcriptWindow: { startIndex: 10, pathLength: 10 },
  }
  return result
}

type Step =
  | readonly ['open' | 'switch' | 'back', string]
  | readonly ['open at node', string]
  | readonly ['land' | 'land null' | 'fail', string]
  | readonly ['new chat' | 'shell refresh of no Session']
  | readonly ['refresh workspace' | 'load earlier', string]
  | readonly ['sidebar refresh' | 'host event' | 'retry', string]
  | readonly ['hover', string]
  | readonly ['wait']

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
  /** Tree-only reads per Session. */
  readonly treeReads?: Readonly<Record<string, number>>
  /** The Session whose tree `activeSessionTree` holds at the end, or null. */
  readonly tree?: string | null
  /** Steps only flush microtasks; a `wait` step runs the timers. */
  readonly held?: boolean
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
  // A prefetch that landed null is read anew by the open, which is then current: no refresh.
  { name: 'hover lands null, open, lands', steps: [['hover', 'a'], ['land null', 'a'], ['open', 'a'], ['land', 'a']], shown: 'a', failure: null, reads: { a: 2 } },
  { name: 'hover lands, open at a node fails, open in flight', steps: [['hover', 'a'], ['land', 'a'], ['open at node', 'a'], ['fail', 'a'], ['open', 'a']], shown: null, failure: null, reads: { a: 3 } },
  // A refresh of a Session the view left reads its tree alone, never its workspace.
  { name: 'open, lands, switch in flight, Host event of the left Session, switch lands', steps: [['open', 'a'], ['land', 'a'], ['switch', 'b'], ['host event', 'a'], ['land', 'b']], shown: 'b', failure: null, reads: { a: 1, b: 1 } },
  { name: 'open, lands, switch fails, Host event of the left Session lands', steps: [['open', 'a'], ['land', 'a'], ['switch', 'b'], ['fail', 'b'], ['host event', 'a'], ['land', 'a']], shown: 'a', failure: 'b', reads: { a: 1, b: 1 } },
  // A trailing read runs only while its flight is current.
  { name: 'open in flight, Host event trailing, New chat, both settle', steps: [['open', 'a'], ['host event', 'a'], ['new chat'], ['land', 'a'], ['land', 'a']], shown: null, failure: null, reads: { a: 1 } },
  { name: 'open in flight, Host event trailing, switch, all settle', steps: [['open', 'a'], ['host event', 'a'], ['switch', 'b'], ['land', 'a'], ['land', 'b'], ['land', 'a']], shown: 'b', failure: null, reads: { a: 1, b: 1 } },
  // Only the route changes what the view shows: a refresh of no Session leaves it.
  { name: 'reload: open, shell refresh of no Session, shell refresh of it, lands', steps: [['open', 'a'], ['shell refresh of no Session'], ['host event', 'a'], ['land', 'a'], ['land', 'a']], shown: 'a', failure: null, reads: { a: 2 } },
  { name: 'clone: refresh its workspace before the view opens it, open, lands', steps: [['refresh workspace', 'a'], ['open', 'a'], ['land', 'a']], shown: 'a', failure: null, reads: { a: 1 } },
  { name: 'open, lands, refresh the workspace of another Session', steps: [['open', 'b'], ['land', 'b'], ['refresh workspace', 'a']], shown: 'b', failure: null, reads: { a: 0, b: 1 } },
  // The view's read drops tree-only reads in flight, and their trailing reads.
  { name: 'sidebar refresh of another Session twice, switch, lands', held: true, steps: [['sidebar refresh', 'x'], ['sidebar refresh', 'x'], ['switch', 'b'], ['land', 'b'], ['wait']], shown: 'b', failure: null, tree: 'b', reads: { x: 0 } },
  { name: 'open, lands, switch in flight, page the left Session, switch lands', steps: [['open', 'a'], ['land', 'a'], ['switch', 'b'], ['load earlier', 'a'], ['land', 'b']], shown: 'b', failure: null, reads: { a: 1, b: 1 }, treeReads: { a: 0 } },
  { name: 'sidebar refresh of another Session twice, New chat inside the grace', held: true, steps: [['sidebar refresh', 'x'], ['sidebar refresh', 'x'], ['new chat'], ['wait']], shown: null, failure: null, tree: null, reads: { x: 0 } },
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
    .with('new chat', () => void store.showSessionWorkspace(null))
    .with('shell refresh of no Session', () => void store.refreshSessionTree(null))
    .with('refresh workspace', () => void store.refreshSessionWorkspace(id))
    .with('load earlier', () => void store.loadEarlierTranscript(id))
    .with('hover', () => store.prefetchSessionWorkspace(id))
    .with('land', 'land null', 'fail', (outcome) => settle(name, outcome))
    .with('sidebar refresh', 'host event', 'retry', () => void store.refreshSessionTree(id))
    .with('wait', () => undefined)
    .exhaustive()
}

/** Long enough for a tree read's grace and the trailing read that follows it. */
const OUTLAST_TREE_READS_MS = SESSION_TREE_READ_GRACE_MS * 3

function afterStep(step: Step, held: boolean) {
  const runsTimers = !held || step[0] === 'wait'
  return vi.advanceTimersByTimeAsync(runsTimers ? OUTLAST_TREE_READS_MS : 0)
}

function routedOf(steps: readonly Step[]) {
  let routed: string | null = null
  for (const [event, name = ''] of steps) {
    routed = match(event)
      .with('open', 'switch', 'back', 'open at node', () => name)
      .with('new chat', () => null)
      .otherwise(() => routed)
  }
  return routed
}

/** Lands every read still in flight, and the reads those start, until none is left. */
async function landEverything() {
  for (let round = 0; round < 10 && pending.length > 0; round += 1) {
    for (const read of pending.splice(0)) read.resolve(workspace(read.id))
    await vi.advanceTimersByTimeAsync(OUTLAST_TREE_READS_MS)
  }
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
  resetSessionWorkspaceReadsForTests()
  useSessionStore.setState(initialSessions, true)
})

const idOf = (name: string | null) => name && sessionOf(name)

/** The row's columns, read as the last step leaves the store. */
function expectColumns(row: Row) {
  const state = useSessionStore.getState()
  expect(state.activeWorkspace?.tree.session.id ?? null).toBe(idOf(row.shown))
  expect(state.workspaceReadFailure?.sessionId ?? null).toBe(idOf(row.failure))
  if (row.error !== undefined) expect(state.error !== null).toBe(row.error)
  for (const [name, count] of Object.entries(row.reads ?? {})) {
    const reads = mockApi.getSessionWorkspace.mock.calls.filter(([id]) => id === sessionOf(name))
    expect(reads, `workspace reads of ${name}`).toHaveLength(count)
  }
  for (const [name, count] of Object.entries(row.treeReads ?? {})) {
    const reads = mockApi.getSessionTree.mock.calls.filter(([id]) => id === sessionOf(name))
    expect(reads, `tree reads of ${name}`).toHaveLength(count)
  }
  if (row.tree !== undefined) {
    expect(state.activeSessionTree?.session.id ?? null).toBe(idOf(row.tree))
  }
}

/** The routed column: its read was never superseded, so once every read lands it is shown. */
async function expectRoutedNeverSuperseded(row: Row) {
  await landEverything()
  const state = useSessionStore.getState()
  // A failure is what the view shows over any workspace still held.
  const outcome =
    state.workspaceReadFailure?.sessionId ?? state.activeWorkspace?.tree.session.id ?? null
  expect(outcome, 'the routed Session once every read lands').toBe(idOf(routedOf(row.steps)))
}

describe('Session view read sequences (issue 547)', () => {
  it.each(rows.map((row, index) => ({ ...row, index })))('$name', async (row) => {
    prefix = `row${String(row.index)}-`
    for (const step of row.steps) {
      run(step)
      await afterStep(step, row.held ?? false)
    }
    expectColumns(row)
    await expectRoutedNeverSuperseded(row)
  })
})
