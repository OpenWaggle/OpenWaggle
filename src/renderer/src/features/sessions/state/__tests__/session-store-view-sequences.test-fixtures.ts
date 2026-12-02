import { MessageId, SessionBranchId, SessionId, SessionNodeId } from '@shared/types/brand'
import type { SessionWorkspace, SessionWorkspaceSelection } from '@shared/types/session'

/*
 * The rows of `session-store-view-sequences.unit.test.ts` (issue 547): each a sequence of view
 * events and the state it ends on. Its header says what each event calls.
 */

/** A Session's workspace as the Host returns it, named by its id. */
export function workspace(id: string) {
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
    // One loaded entry, so a page asks for more than the first window.
    transcriptPath: [
      {
        node: {
          id: SessionNodeId(`${id}:n1`),
          sessionId,
          parentId: null,
          piEntryType: 'message',
          kind: 'assistant_message',
          timestampMs: 1,
          createdOrder: 1,
          pathDepth: 0,
          hasMessage: true,
          message: { id: MessageId(`${id}:n1`), role: 'assistant', parts: [], createdAt: 1 },
        },
        isActive: true,
      },
    ],
    // Entries before the loaded window, so the reader can page back.
    transcriptWindow: { startIndex: 10, pathLength: 10 },
  }
  return result
}

export type Step =
  | readonly ['open' | 'switch' | 'back', string]
  | readonly ['open at node', string]
  | readonly ['land' | 'land null' | 'fail' | 'fail tree', string]
  | readonly ['new chat']
  | readonly ['refresh workspace' | 'load earlier' | 'load through', string]
  | readonly ['sidebar refresh' | 'host event' | 'retry', string]
  | readonly ['hover', string]
  | readonly ['wait']

export interface Row {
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
  /** The node each workspace read of a Session selected, in order (null: its opening one). */
  readonly selections?: Readonly<Record<string, readonly (string | null)[]>>
  /** The entries each workspace read of a Session asked for, in order. */
  readonly windows?: Readonly<Record<string, readonly number[]>>
  /** Tree-only reads per Session. */
  readonly treeReads?: Readonly<Record<string, number>>
  /** The Session whose tree `activeSessionTree` holds at the end, or null. */
  readonly tree?: string | null
  /** Steps only flush microtasks; a `wait` step runs the timers. */
  readonly held?: boolean
}

export const OPENING: SessionWorkspaceSelection = { branchId: null, nodeId: null }
export const AT_NODE: SessionWorkspaceSelection = { branchId: null, nodeId: SessionNodeId('node') }

// prettier-ignore
export const rows: readonly Row[] = [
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
  { name: 'clone: refresh its workspace before the view opens it, open, lands', steps: [['refresh workspace', 'a'], ['open', 'a'], ['land', 'a']], shown: 'a', failure: null, reads: { a: 1 } },
  { name: 'open, lands, refresh the workspace of another Session', steps: [['open', 'b'], ['land', 'b'], ['refresh workspace', 'a']], shown: 'b', failure: null, reads: { a: 0, b: 1 } },
  // The view's read drops tree-only reads in flight, and their trailing reads.
  { name: 'sidebar refresh of another Session twice, switch, lands', held: true, steps: [['sidebar refresh', 'x'], ['sidebar refresh', 'x'], ['switch', 'b'], ['land', 'b'], ['wait']], shown: 'b', failure: null, tree: 'b', reads: { x: 0 } },
  { name: 'open, lands, switch in flight, read the left Session through a node, switch lands', steps: [['open', 'a'], ['land', 'a'], ['switch', 'b'], ['load through', 'a'], ['land', 'b']], shown: 'b', failure: null, reads: { a: 1, b: 1 }, treeReads: { a: 0 } },
  { name: 'open, lands, switch in flight, page the left Session, switch lands', steps: [['open', 'a'], ['land', 'a'], ['switch', 'b'], ['load earlier', 'a'], ['land', 'b']], shown: 'b', failure: null, reads: { a: 1, b: 1 }, treeReads: { a: 0 } },
  { name: 'sidebar refresh of another Session twice, New chat inside the grace', held: true, steps: [['sidebar refresh', 'x'], ['sidebar refresh', 'x'], ['new chat'], ['wait']], shown: null, failure: null, tree: null, reads: { x: 0 } },
  // Opening what the view already shows, or is reading, reads nothing more.
  { name: 'open, lands, open again', steps: [['open', 'a'], ['land', 'a'], ['open', 'a']], shown: 'a', failure: null, reads: { a: 1 } },
  { name: 'open in flight, open again, lands', steps: [['open', 'a'], ['open', 'a'], ['land', 'a']], shown: 'a', failure: null, reads: { a: 1 } },
  // A trailing read dropped for another selection of the same Session waits on that read instead.
  { name: 'open in flight, Host event trailing, open at a node, all land', steps: [['open', 'a'], ['host event', 'a'], ['open at node', 'a'], ['land', 'a'], ['land', 'a'], ['land', 'a']], shown: 'a', failure: null, selections: { a: [null, 'node'] } },
  // Paging the view's own Session.
  { name: 'open, lands, load earlier, lands', steps: [['open', 'a'], ['land', 'a'], ['load earlier', 'a'], ['land', 'a']], shown: 'a', failure: null, reads: { a: 2 }, windows: { a: [200, 201] } },
  { name: 'open in flight, load earlier', steps: [['open', 'a'], ['load earlier', 'a']], shown: null, failure: null, reads: { a: 1 } },
  { name: 'open, lands, load earlier in flight, New chat', steps: [['open', 'a'], ['land', 'a'], ['load earlier', 'a'], ['new chat']], shown: null, failure: null, reads: { a: 2 } },
  { name: 'open, lands, load earlier in flight, switch, both land', steps: [['open', 'a'], ['land', 'a'], ['load earlier', 'a'], ['switch', 'b'], ['land', 'a'], ['land', 'b']], shown: 'b', failure: null, reads: { a: 2, b: 1 }, windows: { b: [200] } },
  { name: 'open, lands, load through a saved position, lands', steps: [['open', 'a'], ['land', 'a'], ['load through', 'a'], ['land', 'a']], shown: 'a', failure: null, reads: { a: 2 } },
  // A tree read in its grace when the view opens the Session is left to the workspace read.
  { name: 'sidebar refresh of a Session, open it inside the grace, lands', held: true, steps: [['sidebar refresh', 'a'], ['open', 'a'], ['land', 'a'], ['wait']], shown: 'a', failure: null, tree: 'a', reads: { a: 1 }, treeReads: { a: 0 } },
  // A failed refresh of the shown Session keeps what it shows and says why, until one lands.
  { name: 'open, lands, Host event fails', steps: [['open', 'a'], ['land', 'a'], ['host event', 'a'], ['fail', 'a']], shown: 'a', failure: 'a', reads: { a: 2 } },
  { name: 'open, lands, Host event fails, Retry, lands', steps: [['open', 'a'], ['land', 'a'], ['host event', 'a'], ['fail', 'a'], ['retry', 'a'], ['land', 'a']], shown: 'a', failure: null, reads: { a: 3 } },
  // A tree-only read still fills `activeSessionTree`; every consumer matches it by Session id.
  { name: 'open, lands, New chat, sidebar refresh of it', steps: [['open', 'a'], ['land', 'a'], ['new chat'], ['sidebar refresh', 'a']], shown: null, failure: null, tree: 'a', reads: { a: 1 }, treeReads: { a: 1 } },
  // A tree-only read that fails says so, unless a later read superseded it.
  { name: 'open, lands, sidebar refresh of another Session fails', steps: [['open', 'a'], ['land', 'a'], ['sidebar refresh', 'broken'], ['fail tree', 'broken']], shown: 'a', failure: null, error: true, treeReads: { broken: 1 } },
  { name: 'open, lands, sidebar refresh of another Session, switch lands, the refresh fails', steps: [['open', 'a'], ['land', 'a'], ['sidebar refresh', 'broken'], ['switch', 'b'], ['land', 'b'], ['fail tree', 'broken']], shown: 'b', failure: null, error: false, treeReads: { broken: 1 } },
  // A deleted Session's tree read finds none and leaves `activeSessionTree` null; the shown
  // workspace stays, and the sidebar falls back to the catalog's branches for the shown Session.
  { name: 'open, lands, sidebar refresh of a deleted Session', steps: [['open', 'b'], ['land', 'b'], ['sidebar refresh', 'gone']], shown: 'b', failure: null, tree: null, reads: { b: 1 }, treeReads: { gone: 1 } },
]
