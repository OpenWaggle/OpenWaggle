import fs from 'node:fs/promises'
import net, { type Server } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { LOCAL_SESSION_PROTOCOL_NAME } from '@shared/types/local-session-protocol'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SessionHostEventHub } from '../../application/session-host-event-hub'
import { SessionHostLiveness } from '../../application/session-host-liveness'
import { encodeLocalSessionFrame, LocalSessionFrameDecoder } from '../local-session-framing'
import { canConnectToLocalSessionHost } from '../local-session-host-connect-probe'
import { ensureLocalSessionHost } from '../local-session-host-launcher'
import type { LocalSessionHostPaths } from '../local-session-paths'
import { probeLocalSessionHost } from '../local-session-client'
import { type LocalSessionServerHandle, listenLocalSessionServer } from '../local-session-server'

/**
 * A revision-33 Host that is still finishing a Run: it refuses every newer client with
 * `host_upgrade_pending` until it drains, as a released revision-33 Host does.
 */
function listenRevision33Host(endpoint: string, offered: unknown[]) {
  const server = net.createServer((socket) => {
    const decoder = new LocalSessionFrameDecoder()
    socket.on('data', (chunk) => {
      for (const hello of decoder.push(chunk)) {
        offered.push(hello)
        socket.end(
          encodeLocalSessionFrame({
            accepted: false,
            protocol: LOCAL_SESSION_PROTOCOL_NAME,
            code: 'host_upgrade_pending',
            hostInstanceId: 'host-revision-33',
            supportedRevisions: [33],
            blockingRuns: [{ sessionId: 'session-live', runId: 'run-live' }],
            blockingOperations: [],
          }),
        )
      }
    })
  })
  return new Promise<Server>((resolve, reject) => {
    server.once('error', reject)
    server.listen(endpoint, () => resolve(server))
  })
}

describe('Meeting a revision-33 Host during an update (ADR 0079)', () => {
  let temporaryRoot = ''
  let paths: LocalSessionHostPaths
  let replacement: LocalSessionServerHandle | null = null

  beforeEach(async () => {
    temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-host-update-'))
    const credentialPath = path.join(temporaryRoot, 'credential')
    await fs.writeFile(credentialPath, 'a'.repeat(43))
    paths = {
      stateRoot: temporaryRoot,
      legacyDatabasePath: path.join(temporaryRoot, 'legacy.sqlite'),
      databasePath: path.join(temporaryRoot, 'host.sqlite'),
      recoveryDatabasePath: path.join(temporaryRoot, 'recovery.sqlite'),
      credentialPath,
      endpoint: path.join(temporaryRoot, 'host.sock'),
      endpointDirectory: temporaryRoot,
      endpointCapabilityPath: null,
    }
  })

  afterEach(async () => {
    if (replacement) await replacement.close()
    replacement = null
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  it('waits for the old Host to drain, then launches a revision-34 Host', async () => {
    const offered: unknown[] = []
    const oldHost = await listenRevision33Host(paths.endpoint, offered)
    const launch = vi.fn(async () => {
      replacement = await listenLocalSessionServer(paths.endpoint, {
        hostInstanceId: 'host-revision-34',
        eventHub: new SessionHostEventHub({ hostInstanceId: 'host-revision-34' }),
        liveness: new SessionHostLiveness({ idleGracePeriodMs: 60_000, requestShutdown: vi.fn() }),
        authenticate: async () => ({ callerId: 'gui:local-user' }),
        dispatch: async () => ({}),
      })
    })
    const onUpgradePending = vi.fn(() => {
      // The Run ends and the old Host stops listening, as its drain does.
      oldHost.close()
    })

    const negotiation = await ensureLocalSessionHost(
      { paths, clientKind: 'gui', clientVersion: 'next', onUpgradePending },
      {
        canConnect: canConnectToLocalSessionHost,
        probe: probeLocalSessionHost,
        tryAcquireOwnership: async (targetPath) => ({ targetPath, release: async () => undefined }),
        launch,
        now: Date.now,
        wait: (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
        refreshPaths: async (current) => current,
      },
    )

    expect(offered).toEqual([expect.objectContaining({ supportedRevisions: [34] })])
    expect(onUpgradePending).toHaveBeenCalledOnce()
    expect(launch).toHaveBeenCalledOnce()
    expect(negotiation).toMatchObject({
      accepted: true,
      revision: 34,
      hostInstanceId: 'host-revision-34',
      capabilities: expect.arrayContaining(['host:machine-work-v1']),
    })
  })
})
