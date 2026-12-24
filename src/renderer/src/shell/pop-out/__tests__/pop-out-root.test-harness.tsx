import type { ActiveRunInfo, BackgroundRunSnapshot } from '@shared/types/background-run'
import { MessageId, SessionId, SupportedModelId } from '@shared/types/brand'
import type { GitStatusSummary } from '@shared/types/git'
import type { OpenWaggleApi } from '@shared/types/openwaggle-api'
import type { SessionDetail, SessionSummary } from '@shared/types/session'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  type AnyRouter,
  createMemoryHistory,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { act, type RenderResult, render, screen, waitFor } from '@testing-library/react'
import { expect, vi } from 'vitest'
import { routeTree } from '@/routeTree.gen'

/*
 * A Session pop-out as the app starts it: the real route tree, its root guard and its shell, over a
 * bridge that answers like the preload. A test file mocks `@/shared/lib/window-role` with a
 * pop-out role for `POPPED_OUT`, and `@/shared/lib/ipc` with `preloadApiOf(holder)`, whose
 * `holder.api` each test sets to a fresh `popOutBridge().api`; nothing else.
 */

export const POPPED_OUT = SessionId('popped-out')
export const OTHER = SessionId('other')
export const PROJECT = '/repo/openwaggle'
export const BRANCH = 'feature/pop'
const MODEL = SupportedModelId('claude-sonnet-4-5')

export function poppedOutDetail() {
  const detail: SessionDetail = {
    id: POPPED_OUT,
    title: 'Popped out',
    projectPath: PROJECT,
    messages: [
      {
        id: MessageId('user-1'),
        role: 'user',
        parts: [{ type: 'text', text: 'Change the files' }],
        createdAt: 1,
      },
    ],
    createdAt: 1,
    updatedAt: 2,
  }
  return detail
}

export function catalogSummary(overrides: Partial<SessionSummary> = {}) {
  const summary: SessionSummary = {
    id: POPPED_OUT,
    title: 'Popped out',
    projectPath: PROJECT,
    messageCount: 1,
    createdAt: 1,
    updatedAt: 2,
    ...overrides,
  }
  return summary
}

/** The Run the Host is streaming in the pop-out's Session, as `agent:list-active-runs` lists it. */
export function streamingRun() {
  const run: ActiveRunInfo = {
    activity: 'agent-run',
    sessionId: POPPED_OUT,
    model: MODEL,
    mode: 'classic',
    startedAt: 3,
    activityEvents: [],
  }
  return run
}

/** That Run's reconnect buffer: the answer it is streaming now. */
export function streamingRunBuffer(text: string) {
  const snapshot: BackgroundRunSnapshot = {
    ...streamingRun(),
    runId: 'run-1',
    messageId: 'live-assistant-1',
    parts: [{ type: 'text', text }],
  }
  return snapshot
}

function gitStatus() {
  const status: GitStatusSummary = {
    branch: BRANCH,
    additions: 0,
    deletions: 0,
    filesChanged: 0,
    changedFiles: [],
    clean: true,
    ahead: 0,
    behind: 0,
  }
  return status
}

/** The preload's subscription members, by name. */
type SubscriptionName = {
  [Name in keyof OpenWaggleApi]: Name extends `on${string}` ? Name : never
}[keyof OpenWaggleApi]
type ListenerArguments<Name extends SubscriptionName> = OpenWaggleApi[Name] extends (
  listener: (...payload: infer Payload) => unknown,
) => unknown
  ? Payload
  : never

type Listener = (...payload: never[]) => unknown

/** The catalog's pages and lookups by id, as the Host answers them for `sessions`. */
function catalogOf(sessions: readonly SessionSummary[]) {
  return {
    listSessionCatalogPage: vi.fn(async (archived: boolean) => ({
      sessions: sessions.filter((session) => (session.archived === true) === archived),
    })),
    listSessionsByIds: vi.fn(async (ids: readonly string[]) =>
      sessions.filter((session) => ids.includes(String(session.id))),
    ),
  }
}

/**
 * The members the pop-out reads at its start, answered as the main process would, with `catalog`
 * as the Session catalog.
 */
function invokeMembers(catalog: readonly SessionSummary[]) {
  return {
    ...catalogOf(catalog),
    getSessionPopOutState: vi.fn(async () => ({ sessionId: POPPED_OUT })),
    readSessionPopOutDrafts: vi.fn(async () => null),
    syncSessionPopOutDrafts: vi.fn(async () => undefined),
    getSessionDetail: vi.fn(async (sessionId: SessionId) =>
      sessionId === POPPED_OUT ? poppedOutDetail() : null,
    ),
    getSessionWorkspace: vi.fn(async () => null),
    updateSessionTreeUiState: vi.fn(async () => undefined),
    listTurnCheckpoints: vi.fn(async () => []),
    listPinnedSessions: vi.fn(async () => []),
    listParallelWaggleGroups: vi.fn(async () => []),
    listHeldParallelWaggleSessions: vi.fn(async () => []),
    listActiveRuns: vi.fn<() => Promise<readonly ActiveRunInfo[]>>(async () => []),
    getBackgroundRun: vi.fn<() => Promise<BackgroundRunSnapshot | null>>(async () => null),
    getGitStatus: vi.fn(async (_workingPath: string) => gitStatus()),
    listGitBranches: vi.fn(async (_repositoryPath: string) => ({
      currentBranch: BRANCH,
      branches: [],
    })),
    setDesktopNotificationViewingSession: vi.fn(async (_sessionId: string | null) => undefined),
    returnSessionPopOut: vi.fn(async (_request: object) => ({ sessionId: null })),
    openInMainWindow: vi.fn(async (_request: object) => undefined),
    closeSessionPopOut: vi.fn(async (_request: object) => ({ sessionId: null })),
  }
}

/**
 * The bridge over `catalog`: every invoke member above, and every `on…` member a subscription the
 * test can deliver to with `emit`, as the main process sends on that channel.
 */
export function popOutBridge(catalog: readonly SessionSummary[] = [catalogSummary()]) {
  const members = invokeMembers(catalog)
  const listeners = new Map<string, Set<Listener>>()
  const subscribe = (name: string) => (listener: Listener) => {
    const set = listeners.get(name) ?? new Set<Listener>()
    listeners.set(name, set)
    set.add(listener)
    return () => {
      set.delete(listener)
    }
  }
  const subscription = (name: string | symbol): name is string =>
    typeof name === 'string' && name.startsWith('on')
  const api = new Proxy(members, {
    get(target, name, receiver) {
      const member: unknown = Reflect.get(target, name, receiver)
      if (member !== undefined || !subscription(name)) return member
      return subscribe(name)
    },
    // The preload has every subscription member (`'onSessionHostEvent' in api`).
    has: (target, name) => Reflect.has(target, name) || subscription(name),
  })
  function emit<Name extends SubscriptionName>(name: Name, ...payload: ListenerArguments<Name>) {
    act(() => {
      for (const listener of [...(listeners.get(name) ?? [])]) {
        Reflect.apply(listener, undefined, payload)
      }
    })
  }
  const listening = (name: SubscriptionName) => (listeners.get(name)?.size ?? 0) > 0
  return { api, members, emit, listening }
}

/** An interface, so declarations name it instead of spelling out Testing Library's queries. */
export interface PopOutRootRenderResult extends RenderResult {
  readonly router: AnyRouter
  readonly queryClient: QueryClient
}

/** The pop-out's first load reads its chunks, its drafts and its Session: slower under load. */
const FIRST_LOAD = { timeout: 5_000 }

/** Renders the app's route tree at `path` and waits for the pop-out's transcript. */
export async function renderPopOutRoot(path = `/sessions/${POPPED_OUT}`) {
  const queryClient = new QueryClient()
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [path] }),
    context: { queryClient },
    // jsdom has no window.scrollTo; a router that never restores scroll does not call it.
    scrollRestoration: () => false,
  })
  const view = render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  await waitFor(
    () => expect(view.container.querySelector('[data-qa="pop-out-shell"]')).not.toBeNull(),
    FIRST_LOAD,
  )
  await screen.findByText('Change the files', undefined, FIRST_LOAD)
  const result: PopOutRootRenderResult = { ...view, router, queryClient }
  return result
}
