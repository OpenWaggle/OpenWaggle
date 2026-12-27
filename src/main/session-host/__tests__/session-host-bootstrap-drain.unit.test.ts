import { LOCAL_HOST_CONTRACT_VERSION } from '@shared/types/local-host'
import { LOCAL_SESSION_CURRENT_REVISION } from '@shared/types/local-session-protocol'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  startLocalSessionHost: vi.fn<(input: StartLocalSessionHostInput) => Promise<unknown>>(
    async () => ({ eventHub: { hostInstanceId: 'host-1' } }),
  ),
  recordProcess: vi.fn<(input: { databasePath: string; hostInstanceId: string }) => unknown>(),
  removeProcessRecord: vi.fn(async () => undefined),
  interruptAllSessionRuns: Symbol('interruptAllSessionRuns effect'),
}))

vi.mock('../local-session-host-runtime', () => ({
  startLocalSessionHost: (input: StartLocalSessionHostInput) => mocks.startLocalSessionHost(input),
}))
vi.mock('../session-host-process-record', () => ({
  recordSessionHostProcess: (input: { databasePath: string; hostInstanceId: string }) => {
    mocks.recordProcess(input)
    return { written: Promise.resolve(true), remove: mocks.removeProcessRecord }
  },
}))
vi.mock('../local-user-credential', () => ({
  ensureLocalUserCredential: async () => 'local-user-credential',
}))
vi.mock('../../application/session-run-interruption', () => ({
  interruptAllSessionRuns: () => mocks.interruptAllSessionRuns,
}))

import type { StartLocalSessionHostInput } from '../local-session-host-runtime'
import type { LocalSessionHostPaths } from '../local-session-paths'
import { startAppSessionHost } from '../session-host-bootstrap'
import { SESSION_HOST_SERVICE_SWITCH } from '../../host-main-file'
import { readSessionHostUpgradeBlockers } from '../session-host-upgrade-blockers'
import { bindHostShellIdentityForTest } from '../../test-support/host-shell-bindings'

const paths: LocalSessionHostPaths = {
  stateRoot: '/tmp/openwaggle-test',
  legacyDatabasePath: '/tmp/openwaggle-test/legacy.sqlite',
  databasePath: '/tmp/openwaggle-test/session-host.sqlite',
  recoveryDatabasePath: '/tmp/openwaggle-test/recovery.sqlite',
  credentialPath: '/tmp/openwaggle-test/local-user.credential',
  endpoint: '/tmp/openwaggle-test/host.sock',
  endpointDirectory: '/tmp/openwaggle-test',
  endpointCapabilityPath: null,
}

describe('Session Host bootstrap', () => {
  it('interrupts every Run through the app runtime when a drain reaches its deadline', async () => {
    const ranEffects: unknown[] = []
    const runEffect = async <A, E, R>(effect: Effect.Effect<A, E, R>) => {
      ranEffects.push(effect)
      // The first effect reads the settings; nothing else needs a value here.
      return fromAny<A, unknown>(ranEffects.length === 1 ? DEFAULT_SETTINGS : undefined)
    }

    await startAppSessionHost({
      paths,
      runEffect,
      startOwnedServices: async () => undefined,
      stopOwnedServices: async () => undefined,
    })
    const input = mocks.startLocalSessionHost.mock.calls[0]?.[0]
    expect(input?.interruptRunsAtDrainDeadline).toBeTypeOf('function')
    await input?.interruptRunsAtDrainDeadline?.()

    expect(ranEffects.at(-1)).toBe(mocks.interruptAllSessionRuns)
    expect(Effect.isEffect(ranEffects[0])).toBe(true)
  })

  it('tells an update stop which process to wait for', async () => {
    mocks.startLocalSessionHost.mockClear()
    await startAppSessionHost({
      paths,
      runEffect: async <A, E, R>(_effect: Effect.Effect<A, E, R>) =>
        fromAny<A, unknown>(DEFAULT_SETTINGS),
      startOwnedServices: async () => undefined,
      stopOwnedServices: async () => undefined,
    })
    const input = mocks.startLocalSessionHost.mock.calls[0]?.[0]
    if (!input) throw new Error('The Host did not start.')

    const result = await input.dispatch(
      fromPartial({
        caller: { callerId: 'gui:local-user' },
        negotiatedRevision: LOCAL_SESSION_CURRENT_REVISION,
        payload: {
          contract: 'local-host-v1',
          request: {
            contractVersion: LOCAL_HOST_CONTRACT_VERSION,
            operation: 'stop',
            purpose: 'update',
          },
        },
        requestHostStop: () => ({ hostInstanceId: 'host-1', runningActions: 0 }),
      }),
    )

    // macOS counts the Host until this process exits, which is after its socket closes.
    expect(result).toMatchObject({ response: { processId: process.pid } })
  })

  it('records its process once it listens and keeps the record until the profile is released', async () => {
    mocks.startLocalSessionHost.mockClear()
    mocks.recordProcess.mockClear()
    mocks.removeProcessRecord.mockClear()
    const beforeRelease = vi.fn<(task: () => Promise<void>) => void>()
    await startAppSessionHost({
      paths,
      externalOwnership: {
        targetPath: paths.databasePath,
        release: async () => undefined,
        beforeRelease,
      },
      runEffect: async <A, E, R>(_effect: Effect.Effect<A, E, R>) =>
        fromAny<A, unknown>(DEFAULT_SETTINGS),
      startOwnedServices: async () => undefined,
      stopOwnedServices: async () => undefined,
    })

    expect(mocks.recordProcess).toHaveBeenCalledExactlyOnceWith({
      databasePath: paths.databasePath,
      hostInstanceId: 'host-1',
    })
    await mocks.startLocalSessionHost.mock.calls[0]?.[0].stopOwnedServices?.()
    // A Host that hangs from here on still owns the profile, so a restart must be able to prove it.
    expect(mocks.removeProcessRecord).not.toHaveBeenCalled()
    await beforeRelease.mock.calls[0]?.[0]()
    expect(mocks.removeProcessRecord).toHaveBeenCalledOnce()
  })

  it('reads upgrade blockers through the app runtime, never by opening the database file', async () => {
    mocks.startLocalSessionHost.mockClear()
    const blockers = {
      blockingRuns: [
        { sessionId: 'session-a', runId: 'run-a' },
        { sessionId: 'session-b', runId: 'run-b' },
      ],
      blockingOperations: [{ operationId: '1', operation: 'message', targetScope: 'session-a' }],
    }
    const ranEffects: unknown[] = []
    const runEffect = async <A, E, R>(effect: Effect.Effect<A, E, R>) => {
      ranEffects.push(effect)
      return fromAny<A, unknown>(
        effect === readSessionHostUpgradeBlockers ? blockers : DEFAULT_SETTINGS,
      )
    }
    await startAppSessionHost({
      paths,
      runEffect,
      startOwnedServices: async () => undefined,
      stopOwnedServices: async () => undefined,
    })
    const input = mocks.startLocalSessionHost.mock.calls[0]?.[0]

    // The paths above do not exist: a second connection to the file would fail here.
    if (!input) throw new Error('The Host did not start.')
    await expect(input.describeUpgradeBlockers?.()).resolves.toEqual(blockers)
    const stop = await input.dispatch(
      fromPartial({
        caller: { callerId: 'local-user:cli' },
        negotiatedRevision: LOCAL_SESSION_CURRENT_REVISION,
        payload: {
          contract: 'local-host-v1',
          request: { contractVersion: LOCAL_HOST_CONTRACT_VERSION, operation: 'stop' },
        },
        requestHostStop: () => ({ hostInstanceId: 'host-1', runningActions: 0 }),
      }),
    )

    expect(stop).toMatchObject({ response: { blockingRuns: 2 } })
    expect(ranEffects.filter((effect) => effect === readSessionHostUpgradeBlockers)).toHaveLength(2)
  })

  it.each([
    { switches: {}, keepRunningWhileIdle: false },
    // `openwaggle host run` (ADR 0095): a service manager restarts only a failed Host.
    { switches: { [SESSION_HOST_SERVICE_SWITCH]: '' }, keepRunningWhileIdle: true },
  ])(
    'keeps the Host running while idle only with the service switch ($switches)',
    async ({ switches, keepRunningWhileIdle }) => {
      bindHostShellIdentityForTest({ switches })
      mocks.startLocalSessionHost.mockClear()
      try {
        await startAppSessionHost({
          paths,
          runEffect: async <A, E, R>(_effect: Effect.Effect<A, E, R>) =>
            fromAny<A, unknown>(DEFAULT_SETTINGS),
          startOwnedServices: async () => undefined,
          stopOwnedServices: async () => undefined,
        })
      } finally {
        bindHostShellIdentityForTest()
      }

      expect(mocks.startLocalSessionHost.mock.calls[0]?.[0]).toMatchObject({ keepRunningWhileIdle })
    },
  )
})
