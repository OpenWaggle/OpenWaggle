import type { BackgroundRunSnapshot } from '@shared/types/background-run'
import { SessionId, SupportedModelId } from '@shared/types/brand'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LocalSessionWatchInput, LocalSessionWatchResult } from '../local-session-event-client'

const { broadcastToWindowsMock, checkStaleSessionHost } = vi.hoisted(() => ({
  broadcastToWindowsMock: vi.fn(),
  checkStaleSessionHost: vi.fn(),
}))

vi.mock('../gui-session-host-restart-entry', () => ({ checkStaleSessionHost }))

vi.mock('../../utils/broadcast', () => ({
  broadcastToWindows: broadcastToWindowsMock,
  broadcastAgentEvent: (payload: unknown) => broadcastToWindowsMock('agent:event', payload),
}))

const { startRemoteSessionHostRendererBridge } = await import('../session-host-renderer-bridge')
const { clearStreamBuffer, getStreamBuffer } = await import('../../utils/stream-buffer')
const { localSessionHostEndpointHasNoListener } =
  await import('../local-session-host-connect-probe')

const SESSION_ID = SessionId('host-lost-session')

const paths = {
  stateRoot: '/state',
  legacyDatabasePath: '/state/legacy.sqlite',
  databasePath: '/state/host.sqlite',
  recoveryDatabasePath: '/state/recovery.sqlite',
  credentialPath: '/state/credential',
  endpoint: '/state/host.sock',
  endpointDirectory: '/state',
  endpointCapabilityPath: null,
}

const activeRun: BackgroundRunSnapshot = {
  activity: 'agent-run',
  sessionId: SESSION_ID,
  runId: 'run-1',
  model: SupportedModelId('openai/gpt-5.5'),
  mode: 'classic',
  startedAt: 20,
  activityEvents: [],
  parts: [],
}

/**
 * Streams one Host's snapshot with a Run in it, then loses the stream the way a killed Host does,
 * and answers the endpoint probe with `hasNoListener`. Resolves once the bridge subscribes again.
 */
async function loseHostWithRunActive(hasNoListener: boolean) {
  let reportResubscribed: (() => void) | undefined
  const resubscribed = new Promise<void>((resolve) => {
    reportResubscribed = resolve
  })
  const probe = vi.fn(async (_endpoint: string) => hasNoListener)
  const watch = vi.fn<(input: LocalSessionWatchInput) => Promise<LocalSessionWatchResult>>(
    async (input) => {
      if (watch.mock.calls.length > 1) {
        reportResubscribed?.()
        return new Promise<LocalSessionWatchResult>(() => {})
      }
      await input.onSnapshot?.([activeRun])
      throw Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET', syscall: 'read' })
    },
  )
  const stop = startRemoteSessionHostRendererBridge(
    { paths, clientVersion: 'test' },
    {
      watch,
      ensure: async () => undefined,
      wait: async () => undefined,
      logger: { warn: vi.fn(), error: vi.fn() },
      hasNoListener: probe,
    },
  )
  await resubscribed
  await stop()
  return { probe }
}

function runCompletions() {
  return broadcastToWindowsMock.mock.calls
    .filter(([channel]) => channel === 'agent:run-completed')
    .map(([, payload]) => payload)
}

// QA round 6 of #599: a killed Host's Session kept saying "Working · Thinking for 2m".
describe('a Run the Host was running when its event stream ended', () => {
  afterEach(() => {
    broadcastToWindowsMock.mockReset()
    clearStreamBuffer(SESSION_ID)
  })

  it('settles as lost with the Host once nothing listens at its endpoint', async () => {
    const { probe } = await loseHostWithRunActive(true)

    expect(probe).toHaveBeenCalledWith(paths.endpoint, expect.any(AbortSignal))
    expect(runCompletions()).toEqual([{ sessionId: SESSION_ID, runId: 'run-1', hostLost: true }])
    expect(getStreamBuffer(SESSION_ID)).toBeNull()
  })

  it('keeps running while something still listens, as a frozen Host does', async () => {
    await loseHostWithRunActive(false)

    expect(runCompletions()).toEqual([])
    expect(getStreamBuffer(SESSION_ID)).not.toBeNull()
  })
})

/**
 * Streams a snapshot with a Run in it and loses the stream while a Host still listens at the
 * endpoint. The next subscription ends with `resyncReason`, and the one after it streams a
 * snapshot without the Run. Resolves once the bridge subscribes a fourth time.
 */
async function resyncWithoutTheRun(resyncReason: 'host-restarted' | 'cursor-expired') {
  let reportResubscribed: (() => void) | undefined
  const resubscribed = new Promise<void>((resolve) => {
    reportResubscribed = resolve
  })
  const cursor = { hostInstanceId: 'host-before', sequence: 4 }
  const watch = vi.fn<(input: LocalSessionWatchInput) => Promise<LocalSessionWatchResult>>(
    async (input) => {
      const call = watch.mock.calls.length
      if (call === 1) {
        await input.onSnapshot?.([activeRun])
        await input.onCursor?.(cursor)
        throw Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET', syscall: 'read' })
      }
      if (call === 2) return { status: 'resync-required', reason: resyncReason, cursor }
      if (call === 3) {
        await input.onSnapshot?.([])
        return { status: 'closed' }
      }
      reportResubscribed?.()
      return new Promise<LocalSessionWatchResult>(() => {})
    },
  )
  const stop = startRemoteSessionHostRendererBridge(
    { paths, clientVersion: 'test' },
    {
      watch,
      ensure: async () => undefined,
      wait: async () => undefined,
      logger: { warn: vi.fn(), error: vi.fn() },
      hasNoListener: async () => false,
    },
  )
  await resubscribed
  await stop()
}

/*
 * Review of #663: when the window noticed a Host's death only after the next Host was up, the
 * probe found that Host listening, and the resync settled the Run as an ordinary missed
 * settlement. The sidebar read the Run as done until the catalog showed it interrupted.
 */
describe('a Run missing from the snapshot of a resync', () => {
  afterEach(() => {
    broadcastToWindowsMock.mockReset()
    checkStaleSessionHost.mockReset()
    clearStreamBuffer(SESSION_ID)
  })

  it('settles as lost with the Host when the Host restarted since the stream ended', async () => {
    await resyncWithoutTheRun('host-restarted')

    expect(runCompletions()).toEqual([{ sessionId: SESSION_ID, runId: 'run-1', hostLost: true }])
    // The new Host is checked for a login that ended (ADR 0109), and only a new one.
    expect(checkStaleSessionHost).toHaveBeenCalledOnce()
  })

  it('settles as a missed settlement when the same Host only dropped the cursor', async () => {
    await resyncWithoutTheRun('cursor-expired')

    expect(runCompletions()).toEqual([{ sessionId: SESSION_ID, runId: 'run-1' }])
    expect(checkStaleSessionHost).not.toHaveBeenCalled()
  })
})

describe('the endpoint probe', () => {
  it('finds no listener where no socket file is', async () => {
    await expect(
      localSessionHostEndpointHasNoListener('/nonexistent/openwaggle-probe-test.sock'),
    ).resolves.toBe(true)
  })
})
