import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type {
  DesktopCommandEnvelope,
  DesktopServiceRequest,
  DesktopServiceResponse,
} from '@shared/types/desktop-service'
import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { vi } from 'vitest'
import {
  brokerHarness,
  browserResult,
} from '../../application/__tests__/desktop-service-broker.test-harness'
import type { DesktopLeaseTiming } from '../../application/desktop-service-leases'
import { dispatchDesktopServiceRequest } from '../../application/desktop-service-request-dispatcher'
import { SessionHostEventHub } from '../../application/session-host-event-hub'
import {
  SessionHostLiveness,
  type SessionHostLivenessOptions,
} from '../../application/session-host-liveness'
import { DesktopServiceBroker } from '../../ports/desktop-service-broker'
import { startGuiDesktopServiceBridge } from '../gui-desktop-service-bridge'
import type { GuiDesktopServiceExecutor } from '../gui-desktop-service-executor'
import type { GuiDesktopServiceLifecycle } from '../gui-desktop-service-lifecycle'
import { makeGuiDesktopServiceRequest } from '../gui-desktop-service-request'
import type { LocalSessionHostPaths } from '../local-session-paths'
import { listenLocalSessionServer } from '../local-session-server'

export const DESKTOP_GUI_ID = '00000000-0000-4000-8000-0000000000d1'

export async function waitUntil(check: () => boolean, timeoutMs: number, label: string) {
  const deadline = Date.now() + timeoutMs
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}`)
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

/**
 * A real Session Host server that answers `desktop-service-v1` with the Host's broker, as the
 * Host's dispatcher does, and its real liveness, so a drain admits and holds what the Host's does.
 * `stopRequested` is when the liveness asked the Host to stop.
 */
export async function startDesktopHost(
  options: {
    readonly timing?: DesktopLeaseTiming
    readonly liveness?: Partial<SessionHostLivenessOptions>
  } = {},
) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ow-desktop-drain-')))
  const credentialPath = path.join(root, 'credential')
  await fs.writeFile(credentialPath, 'a'.repeat(43))
  const paths: LocalSessionHostPaths = {
    stateRoot: root,
    legacyDatabasePath: path.join(root, 'legacy.sqlite'),
    databasePath: path.join(root, 'host.sqlite'),
    recoveryDatabasePath: path.join(root, 'recovery.sqlite'),
    credentialPath,
    endpoint: path.join(root, 'host.sock'),
    endpointDirectory: root,
    endpointCapabilityPath: null,
  }
  const { broker } = brokerHarness([], null, options.timing)
  const stop: { requestedAt: number | null } = { requestedAt: null }
  const liveness = new SessionHostLiveness({
    idleGracePeriodMs: 600_000,
    requestShutdown: () => {
      stop.requestedAt ??= Date.now()
    },
    ...options.liveness,
  })
  const handle = await listenLocalSessionServer(paths.endpoint, {
    hostInstanceId: 'host-desktop',
    eventHub: new SessionHostEventHub({ hostInstanceId: 'host-desktop' }),
    liveness,
    authenticate: async () => ({ callerId: 'gui:local-user' }),
    dispatch: ({ caller, payload }) => {
      const request = fromAny<{ readonly request: DesktopServiceRequest }, unknown>(payload).request
      return Effect.runPromise(
        dispatchDesktopServiceRequest({ caller, request }).pipe(
          Effect.provideService(DesktopServiceBroker, broker),
        ),
      )
    },
  })
  return {
    paths,
    broker,
    liveness,
    stop,
    async close() {
      broker.close()
      await handle.close()
      await fs.rm(root, { recursive: true, force: true })
    },
  }
}

/**
 * The desktop app's real desktop bridge over the Host's socket. Its executor answers every browser
 * command as the visible tab would; `log` records each request and how the Host answered it.
 */
export async function startDesktopApp(paths: LocalSessionHostPaths) {
  // Each request with `pending`, `answered`, or the message the Host refused it with.
  const log: { readonly operation: string; outcome: string }[] = []
  const send = makeGuiDesktopServiceRequest(() => paths, 'test')
  const lease = { id: '', detached: false }
  const request = async (message: DesktopServiceRequest) => {
    // After the test the bridge quits without its Host, which may refuse everything by then.
    if (lease.detached) return detachedAnswer(message, lease.id)
    const entry: (typeof log)[number] = { operation: message.operation, outcome: 'pending' }
    log.push(entry)
    try {
      const response = await send(message)
      entry.outcome = 'answered'
      if (response.operation === 'register') lease.id = response.leaseId
      return response
    } catch (error) {
      entry.outcome = error instanceof Error ? error.message : String(error)
      throw error
    }
  }
  const executed: DesktopCommandEnvelope[] = []
  const executor = fromPartial<GuiDesktopServiceExecutor>({
    guiInstanceId: DESKTOP_GUI_ID,
    reconcile: vi.fn(async () => ({ released: [], activeTokens: [] })),
    isIdle: () => true,
    hasActiveFences: () => false,
    cancel: vi.fn(),
    cancelCommands: vi.fn(),
    execute: async (envelope: DesktopCommandEnvelope) => {
      executed.push(envelope)
      return { commandId: envelope.commandId, outcome: 'success' as const, result: browserResult }
    },
  })
  const bridge: GuiDesktopServiceLifecycle = await startGuiDesktopServiceBridge({
    client: { paths, clientVersion: 'test' },
    executor,
    request,
  })
  const since = (index: number, operation: string) =>
    log.slice(index).filter((entry) => entry.operation === operation)
  return {
    bridge,
    log,
    lease,
    executed,
    request,
    since,
    async close() {
      lease.detached = true
      await bridge.stop().catch(() => undefined)
    },
  }
}

/** What the desktop app's bridge is told once the test is over, so it quits without its Host. */
async function detachedAnswer(message: DesktopServiceRequest, leaseId: string) {
  if (message.operation === 'poll') {
    await new Promise((resolve) => setTimeout(resolve, 10))
    const poll: DesktopServiceResponse = {
      operation: 'poll',
      commands: [],
      cancelledCommandIds: [],
      fences: [],
    }
    return poll
  }
  if (message.operation === 'prepareDisconnect') {
    const prepared: DesktopServiceResponse = {
      operation: 'prepareDisconnect',
      accepted: true,
      fences: [],
    }
    return prepared
  }
  if (message.operation === 'register' || message.operation === 'recoverOwner') {
    const registered: DesktopServiceResponse = {
      operation: 'register',
      leaseId,
      hostInstanceId: 'host-desktop',
      fences: [],
    }
    return registered
  }
  const accepted: DesktopServiceResponse = { operation: message.operation, accepted: true }
  return accepted
}
