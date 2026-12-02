import { match } from '@diegogbrisa/ts-match'
import { SessionId, SessionNodeId } from '@shared/types/brand'
import type { SessionWorkspace, SessionWorkspaceSelection } from '@shared/types/session'
import type { SessionWorkspaceRequest } from '@shared/types/session-transcript-window'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearTranscriptNodeCaches } from '../../lib/session-workspace-window'
import { useSessionStore } from '../session-store'
import {
  resetSessionWorkspaceReadsForTests,
  SESSION_TREE_READ_GRACE_MS,
} from '../session-workspace-reads'
import {
  AT_NODE,
  OPENING,
  type Row,
  rows,
  type Step,
  workspace,
} from './session-store-view-sequences.test-fixtures'

/*
 * Issue 547: the sequences a Session view goes through, each event in flight or landed, end on
 * a state the view can show: the routed Session's workspace, its failure, or a read under way.
 * Never another Session's workspace, a failure the view has left, or a read nobody will land.
 *
 * Events: open (and switch, and back) is the chat route's `showSessionWorkspace`; New chat is the
 * route's `showSessionWorkspace(null)`; a sidebar mutation refresh, a Host event and Retry are
 * each `refreshSessionTree`; a clone's refresh before the view opens it is
 * `refreshSessionWorkspace`; paging is `loadEarlierTranscript`, and a saved reading position
 * `loadTranscriptThrough`; hover is `prefetchSessionWorkspace`. A refresh names a Session: the
 * shell skips its refresh while the chat store has none, as after a reload, so it cannot clear
 * the routed read (`useWorkspaceLifecycle.component.test.tsx`). Every workspace read stays in
 * flight until a `land`, `land null` or `fail` step settles the oldest one for that Session.
 * A Session named `gone` was deleted: its tree reads find nothing. A tree read of a Session
 * named `broken` stays in flight until a `fail tree` step rejects it.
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

/** Tree reads of `broken` Sessions in flight, oldest first. */
const pendingTrees: { id: string; reject: (e: Error) => void }[] = []

function treeOf(sessionId: SessionId) {
  const id = String(sessionId)
  if (id.endsWith('gone')) return Promise.resolve(null)
  if (!id.endsWith('broken')) return Promise.resolve(workspace(id).tree)
  return new Promise<never>((_resolve, reject) => {
    pendingTrees.push({ id, reject })
  })
}

const mockApi = {
  getSessionWorkspace: vi.fn(
    (
      sessionId: SessionId,
      _selection?: SessionWorkspaceSelection,
      _request?: SessionWorkspaceRequest,
    ) =>
      new Promise<SessionWorkspace | null>((resolve, reject) => {
        pending.push({ id: String(sessionId), resolve, reject })
      }),
  ),
  getSessionTree: vi.fn(treeOf),
}

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    getSessionTree: (sessionId: SessionId) => mockApi.getSessionTree(sessionId),
    getSessionWorkspace: (
      sessionId: SessionId,
      selection?: SessionWorkspaceSelection,
      request?: SessionWorkspaceRequest,
    ) => mockApi.getSessionWorkspace(sessionId, selection, request),
  },
}))

let prefix = ''
const sessionOf = (name: string) => SessionId(`${prefix}${name}`)

function settle(name: string, outcome: 'land' | 'land null' | 'fail') {
  const index = pending.findIndex((read) => read.id === String(sessionOf(name)))
  const [read] = index < 0 ? [] : pending.splice(index, 1)
  if (!read) return
  if (outcome === 'fail') read.reject(new Error('Host unavailable'))
  else read.resolve(outcome === 'land' ? workspace(read.id) : null)
}

function failTree(name: string) {
  const index = pendingTrees.findIndex((read) => read.id === String(sessionOf(name)))
  const [read] = index < 0 ? [] : pendingTrees.splice(index, 1)
  read?.reject(new Error('Host unavailable'))
}

function run(step: Step) {
  const store = useSessionStore.getState()
  const [event, name = ''] = step
  const id = sessionOf(name)
  match(event)
    .with('open', 'switch', 'back', () => void store.showSessionWorkspace(id, OPENING))
    .with('open at node', () => void store.showSessionWorkspace(id, AT_NODE))
    .with('new chat', () => void store.showSessionWorkspace(null))
    .with('refresh workspace', () => void store.refreshSessionWorkspace(id))
    .with('load earlier', () => void store.loadEarlierTranscript(id))
    .with('load through', () => void store.loadTranscriptThrough(id, SessionNodeId('earlier')))
    .with('hover', () => store.prefetchSessionWorkspace(id))
    .with('land', 'land null', 'fail', (outcome) => settle(name, outcome))
    .with('fail tree', () => failTree(name))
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
  pendingTrees.length = 0
  mockApi.getSessionWorkspace.mockClear()
  mockApi.getSessionTree.mockClear()
})

afterEach(() => {
  vi.useRealTimers()
  resetSessionWorkspaceReadsForTests()
  clearTranscriptNodeCaches()
  useSessionStore.setState(initialSessions, true)
})

const idOf = (name: string | null) => name && sessionOf(name)

function readsOf(name: string) {
  return mockApi.getSessionWorkspace.mock.calls.filter(([id]) => id === sessionOf(name))
}

/** The selection and window columns: what each workspace read of a Session asked for. */
function expectReadRequests(row: Row) {
  for (const [name, nodes] of Object.entries(row.selections ?? {})) {
    const selected = readsOf(name).map(([, selection]) => selection?.nodeId ?? null)
    expect(selected, `selections of ${name}`).toEqual(nodes)
  }
  for (const [name, entries] of Object.entries(row.windows ?? {})) {
    const asked = readsOf(name).map(([, , request]) => request?.window?.minEntries)
    expect(asked, `windows of ${name}`).toEqual(entries)
  }
}

/** The row's columns, read as the last step leaves the store. */
function expectColumns(row: Row) {
  const state = useSessionStore.getState()
  expect(state.activeWorkspace?.tree.session.id ?? null).toBe(idOf(row.shown))
  expect(state.workspaceReadFailure?.sessionId ?? null).toBe(idOf(row.failure))
  if (row.error !== undefined) expect(state.error !== null).toBe(row.error)
  for (const [name, count] of Object.entries(row.reads ?? {})) {
    expect(readsOf(name), `workspace reads of ${name}`).toHaveLength(count)
  }
  expectReadRequests(row)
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

describe('a trailing read dropped as superseded (issue 547)', () => {
  /** Opens `a`, queues a Host event behind its read, and reports when that refresh settles. */
  async function queueRefreshBehindOpen() {
    prefix = 'successor-'
    const store = useSessionStore.getState()
    void store.showSessionWorkspace(sessionOf('a'), OPENING)
    await vi.advanceTimersByTimeAsync(0)
    let settled = false
    void store.refreshSessionTree(sessionOf('a')).then(() => {
      settled = true
    })
    return () => settled
  }

  it('waits on the read that replaced it when that one reads the same Session', async () => {
    const refreshed = await queueRefreshBehindOpen()
    void useSessionStore.getState().showSessionWorkspace(sessionOf('a'), AT_NODE)
    settle('a', 'land')
    await vi.advanceTimersByTimeAsync(0)
    expect(refreshed(), 'settled before the replacing read landed').toBe(false)

    settle('a', 'land')
    await vi.advanceTimersByTimeAsync(0)
    expect(refreshed()).toBe(true)
    expect(readsOf('a')).toHaveLength(2)
  })

  it('settles without waiting when the view moved to another Session', async () => {
    const refreshed = await queueRefreshBehindOpen()
    void useSessionStore.getState().showSessionWorkspace(sessionOf('b'), OPENING)
    settle('a', 'land')
    await vi.advanceTimersByTimeAsync(0)

    expect(refreshed()).toBe(true)
    expect(readsOf('a')).toHaveLength(1)
    expect(pending.map((read) => read.id)).toEqual([String(sessionOf('b'))])
  })
})
