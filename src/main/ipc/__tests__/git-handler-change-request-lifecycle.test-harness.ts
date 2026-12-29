import type { ChangeRequestDetail } from '@shared/types/change-request-hosted'
import { fromAny } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { afterEach, type Mock, vi } from 'vitest'
import { fakeDriver } from '../../services/source-control/__tests__/change-request-service-fixtures'
import { configureChangeRequestDrivers } from '../../services/source-control/change-request-service-runtime'
import {
  mergeConfirmedSessionChangeRequest,
  sessionChangeRequestMergeCandidate,
} from '../../services/source-control/session-change-request-merge'
import { loadSessionChangeRequestPanel } from '../../services/source-control/session-change-requests'
import {
  decodeSessionMergeArguments,
  decodeSessionRequestArguments,
} from '../../services/source-control/session-request-arguments'
import { registerGitChangeRequestLifecycleHandlers } from '../git/change-request-lifecycle-handler'
import { RelayedHostResult } from '../typed-ipc'

type TestMock = Mock<(...args: unknown[]) => unknown>

interface LifecycleMocks {
  readonly verifySessionWorkingPath: TestMock
  readonly sessionFolderMissingSentence: TestMock
  readonly resolveSourceControlRepository: TestMock
  readonly runGit: TestMock
  /** The change-request driver's list, detail and merge (`runAction`) of the repository. */
  readonly list: TestMock
  readonly detail: TestMock
  readonly runAction: TestMock
  readonly listResourcePage: TestMock
  readonly findResourceByLocator: TestMock
  /** The Session's Linked change requests, as `listForSession` answers them. */
  readonly listLinks: TestMock
  readonly typedHandle: TestMock
  /** Which registration kind each channel used: `host` runs in the Session Host when attached. */
  readonly registrationKinds: Map<string, 'host' | 'relaying' | 'window'>
  readonly showMessageBox: TestMock
  readonly invokeConfiguredHostUi: TestMock
}

const hoistedLifecycleMocks: LifecycleMocks = vi.hoisted(() => ({
  verifySessionWorkingPath: vi.fn(),
  sessionFolderMissingSentence: vi.fn(),
  resolveSourceControlRepository: vi.fn(),
  runGit: vi.fn(),
  list: vi.fn(),
  detail: vi.fn(),
  runAction: vi.fn(),
  listResourcePage: vi.fn(),
  findResourceByLocator: vi.fn(),
  listLinks: vi.fn(),
  typedHandle: vi.fn(),
  registrationKinds: new Map(),
  showMessageBox: vi.fn(),
  invokeConfiguredHostUi: vi.fn(),
}))

// Every file that loads the harness gets the live drivers back after each test.
afterEach(() => {
  configureChangeRequestDrivers(null)
})

vi.mock('../typed-ipc', () => ({
  RelayedHostResult: class {
    readonly value: unknown

    constructor(value: unknown) {
      this.value = value
    }
  },
  // The window relays it (A-F5); the test reaches the Session Host's panel through `hostPanel`.
  hostHandle: (channel: string) => {
    hoistedLifecycleMocks.registrationKinds.set(channel, 'host')
    hoistedLifecycleMocks.typedHandle(channel, (...args: unknown[]) =>
      hostPanel(args[1], args[2], args[3]),
    )
  },
  relayingHandle: (channel: string, handler: unknown) => {
    hoistedLifecycleMocks.registrationKinds.set(channel, 'relaying')
    hoistedLifecycleMocks.typedHandle(channel, handler)
  },
  typedHandle: (channel: string, handler: unknown) => {
    hoistedLifecycleMocks.registrationKinds.set(channel, 'window')
    hoistedLifecycleMocks.typedHandle(channel, handler)
  },
}))

vi.mock('../../application/gui-session-command-router', () => ({
  invokeConfiguredHostUi: hoistedLifecycleMocks.invokeConfiguredHostUi,
}))

vi.mock('../../desktop-ui', () => ({
  browserWindowFromWebContents: vi.fn(() => ({ id: 'owner-window' })),
  showMessageBox: hoistedLifecycleMocks.showMessageBox,
}))

vi.mock('../../ports/session-resource-repository', () => ({
  SessionResourceRepository: Effect.succeed({
    listPage: hoistedLifecycleMocks.listResourcePage,
    findByLocator: hoistedLifecycleMocks.findResourceByLocator,
  }),
}))

vi.mock('../../ports/linked-change-request-repository', () => ({
  LinkedChangeRequestRepository: Effect.succeed({
    listForSession: hoistedLifecycleMocks.listLinks,
  }),
}))

vi.mock('../../services/git/session-working-path', () => ({
  verifySessionWorkingPath: (...args: unknown[]) =>
    Effect.succeed(hoistedLifecycleMocks.verifySessionWorkingPath(...args)),
  sessionFolderMissingSentence: (...args: unknown[]) =>
    Effect.succeed(hoistedLifecycleMocks.sessionFolderMissingSentence(...args)),
}))

vi.mock('../../services/source-control/change-request-provider', () => ({
  resolveSourceControlRepository: hoistedLifecycleMocks.resolveSourceControlRepository,
  resolveSourceControlRepositoryForUrl: vi.fn(async () => null),
}))

vi.mock('../../services/git/mutation-lock', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../services/git/mutation-lock')>()
  // No lock is taken: the mutation runs as it is. What a caller says of its lock stays real.
  return { ...original, withGitMutationLock: (_path: string, effect: unknown) => effect }
})

vi.mock('../../adapters/git/run-git', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../adapters/git/run-git')>()
  return { ...original, runGit: hoistedLifecycleMocks.runGit }
})

export const lifecycleMocks: LifecycleMocks = hoistedLifecycleMocks

/** What the Session Host runs for the inspector panel. */
function hostPanel(rawSessionId: unknown, rawPath: unknown, rawUrl: unknown) {
  const { sessionId, workingPath, requestUrl } = decodeSessionRequestArguments(
    rawSessionId,
    rawPath,
    rawUrl,
  )
  return loadSessionChangeRequestPanel(sessionId, workingPath, requestUrl)
}

/** The ports these operations read are mocked modules above, so nothing is left to provide. */
function runWithMockedPorts<A, E, R>(effect: Effect.Effect<A, E, R>) {
  return Effect.runPromise(fromAny<Effect.Effect<A, E>, Effect.Effect<A, E, R>>(effect))
}

/** The Session Host's side of a merge, which the window relays its candidate and merge to. */
async function emulateHost(channel: unknown, args: unknown) {
  if (!Array.isArray(args)) return { handled: false }
  const { sessionId, workingPath, payload } = decodeSessionMergeArguments(args[0], args[1], args[2])
  if (channel === 'git:change-request:merge-candidate') {
    const result = await runWithMockedPorts(
      sessionChangeRequestMergeCandidate(sessionId, workingPath, payload),
    )
    return { handled: true, result }
  }
  if (channel === 'git:change-request:merge-confirmed') {
    const result = await runWithMockedPorts(
      mergeConfirmedSessionChangeRequest(sessionId, workingPath, payload),
    )
    return { handled: true, result }
  }
  return { handled: false }
}

export function registeredHandler(name: string) {
  const call = hoistedLifecycleMocks.typedHandle.mock.calls.find(
    (entry: unknown[]) => entry[0] === name,
  )
  const handler = call?.[1]
  return typeof handler === 'function'
    ? async (...args: unknown[]) => {
        const result: unknown = await Effect.runPromise(handler(...args))
        return result instanceof RelayedHostResult ? result.value : result
      }
    : undefined
}

/** A request of `url`'s repository, as the driver reads it; github.com/o/r#7 by default. */
export function details(overrides: Partial<ChangeRequestDetail> = {}) {
  const url = overrides.url ?? 'https://github.com/o/r/pull/7'
  const [, owner = 'o', repository = 'r', number = '7'] =
    /^https:\/\/[^/]+\/([^/]+)\/([^/]+)\/pull\/(\d+)/u.exec(url) ?? []
  const result: ChangeRequestDetail = {
    repository: { provider: 'github', host: 'github.com', owner, repository },
    number: Number(number),
    checksState: 'none',
    updatedAt: null,
    body: null,
    title: 'Feature',
    url: 'https://github.com/o/r/pull/7',
    baseRef: 'main',
    headRef: 'feat',
    state: 'open',
    reference: '7',
    headCommit: 'abc123',
    author: 'octocat',
    changedFiles: 1,
    additions: 2,
    deletions: 1,
    files: [{ path: 'src/a.ts', additions: 2, deletions: 1 }],
    checks: [],
    reviewDecision: 'approved',
    mergeability: 'mergeable',
    commentsCount: 0,
    reviewsCount: 1,
    reviewThreadsCount: null,
    unresolvedReviewThreadsCount: null,
    merge: { allowed: true, reason: null, methods: ['merge', 'squash', 'rebase'] },
    ...overrides,
  }
  return result
}

/** A driver's answer, read as the signed-in account. */
export function found(value: ChangeRequestDetail) {
  return { ok: true, value, account: 'octocat' } as const
}

export function resetLifecycleHandlers() {
  hoistedLifecycleMocks.typedHandle.mockReset()
  hoistedLifecycleMocks.registrationKinds.clear()
  hoistedLifecycleMocks.showMessageBox.mockReset().mockResolvedValue({ response: 0 })
  hoistedLifecycleMocks.verifySessionWorkingPath.mockReset().mockReturnValue(true)
  hoistedLifecycleMocks.sessionFolderMissingSentence.mockReset().mockReturnValue(null)
  hoistedLifecycleMocks.runGit.mockReset().mockResolvedValue({
    code: 0,
    stdout: 'feat\n',
    stderr: '',
    missing: false,
  })
  // The driver lists the repository's own requests only.
  hoistedLifecycleMocks.list.mockReset().mockResolvedValue({
    ok: true,
    value: {
      items: [details(), details({ title: 'Second', url: 'https://github.com/o/r/pull/8' })],
      nextCursor: null,
    },
  })
  hoistedLifecycleMocks.listResourcePage.mockReset().mockReturnValue(
    Effect.succeed({
      resources: [
        { kind: 'change-request', isOutput: true, locator: 'https://github.com/o/r/pull/7' },
        { kind: 'change-request', isOutput: true, locator: 'https://github.com/o/r/pull/8' },
        {
          kind: 'change-request',
          isOutput: true,
          locator: 'https://github.com/o/other/pull/9',
        },
      ],
    }),
  )
  hoistedLifecycleMocks.findResourceByLocator.mockReset().mockReturnValue(Effect.succeed(null))
  hoistedLifecycleMocks.listLinks.mockReset().mockReturnValue(Effect.succeed([]))
  hoistedLifecycleMocks.detail.mockReset().mockResolvedValue(found(details()))
  hoistedLifecycleMocks.runAction.mockReset().mockResolvedValue(found(details({ state: 'merged' })))
  hoistedLifecycleMocks.invokeConfiguredHostUi.mockReset().mockImplementation(emulateHost)
  // The inspector reads and merges through the change-request service, never caching a read.
  configureChangeRequestDrivers([
    fakeDriver(
      {
        cachesReads: false,
        needsCheckout: true,
        list: fromAny(hoistedLifecycleMocks.list),
        detail: fromAny(hoistedLifecycleMocks.detail),
        summary: async () => found(details()),
        runAction: fromAny(hoistedLifecycleMocks.runAction),
        findForBranch: async () => found(details()),
      },
      {
        actions: ['merge'],
        mergeMethods: ['merge', 'squash', 'rebase'],
        branchLookup: true,
        forkLookups: true,
      },
    ),
  ])
  hoistedLifecycleMocks.resolveSourceControlRepository.mockReset().mockResolvedValue({
    provider: { id: 'github' },
    info: { id: 'github', host: 'github.com' },
    repository: { provider: 'github', host: 'github.com', owner: 'o', repository: 'r' },
    remoteName: 'origin',
    remoteUrl: 'https://github.com/o/r.git',
    webUrl: 'https://github.com/o/r',
  })
  registerGitChangeRequestLifecycleHandlers()
}
