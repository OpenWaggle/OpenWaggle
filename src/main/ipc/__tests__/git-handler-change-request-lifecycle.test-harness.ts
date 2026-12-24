import type { VcsChangeRequestDetails } from '@shared/types/git'
import { fromAny } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { afterEach, type Mock, vi } from 'vitest'
import { createLegacyCliChangeRequestDriver } from '../../adapters/source-control/legacy-cli-change-request-driver'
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
  readonly resolveSourceControlProvider: TestMock
  readonly runGit: TestMock
  readonly listChangeRequests: TestMock
  readonly getChangeRequestDetails: TestMock
  readonly mergeChangeRequest: TestMock
  readonly resolveChangeRequestForRef: TestMock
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
  resolveSourceControlProvider: vi.fn(),
  runGit: vi.fn(),
  listChangeRequests: vi.fn(),
  getChangeRequestDetails: vi.fn(),
  mergeChangeRequest: vi.fn(),
  resolveChangeRequestForRef: vi.fn(),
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
  resolveSourceControlProvider: hoistedLifecycleMocks.resolveSourceControlProvider,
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

export function details(overrides: Partial<VcsChangeRequestDetails> = {}) {
  const result: VcsChangeRequestDetails = {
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
  hoistedLifecycleMocks.listChangeRequests.mockReset().mockResolvedValue({
    ok: true,
    changeRequests: [
      details(),
      details({ title: 'Second', url: 'https://github.com/o/r/pull/8' }),
      details({ title: 'Foreign', url: 'https://github.com/o/other/pull/9' }),
    ],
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
  hoistedLifecycleMocks.resolveChangeRequestForRef
    .mockReset()
    .mockResolvedValue({ ok: true, changeRequest: details() })
  hoistedLifecycleMocks.getChangeRequestDetails
    .mockReset()
    .mockResolvedValue({ ok: true, changeRequest: details() })
  hoistedLifecycleMocks.mergeChangeRequest
    .mockReset()
    .mockResolvedValue({ ok: true, changeRequest: details({ state: 'merged' }) })
  hoistedLifecycleMocks.invokeConfiguredHostUi.mockReset().mockImplementation(emulateHost)
  const provider = {
    id: 'github',
    listChangeRequests: hoistedLifecycleMocks.listChangeRequests,
    getChangeRequestDetails: hoistedLifecycleMocks.getChangeRequestDetails,
    mergeChangeRequest: hoistedLifecycleMocks.mergeChangeRequest,
    resolveChangeRequestForRef: hoistedLifecycleMocks.resolveChangeRequestForRef,
    account: () => 'octocat',
    forkParent: async () => ({ ok: true, parent: null }),
    findChangeRequestForForkHead: async () => ({
      ok: false,
      code: 'no-change-request',
      message: 'No pull request found for ref.',
    }),
  }
  // The inspector reads its detail through the change-request service; give it the same CLI.
  configureChangeRequestDrivers([
    createLegacyCliChangeRequestDriver('github', async () => fromAny(provider)),
  ])
  hoistedLifecycleMocks.resolveSourceControlProvider.mockReset().mockResolvedValue({
    provider,
    info: { id: 'github', host: 'github.com' },
    repository: { provider: 'github', host: 'github.com', owner: 'o', repository: 'r' },
    remoteName: 'origin',
    remoteUrl: 'https://github.com/o/r.git',
    webUrl: 'https://github.com/o/r',
  })
  registerGitChangeRequestLifecycleHandlers()
}
