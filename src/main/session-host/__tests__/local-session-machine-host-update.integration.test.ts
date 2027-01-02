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

const LIVE_RUN = { sessionId: 'session-live', runId: 'run-live' }

/**
 * A released Host, from revision 33 (beta.52) to 41 (beta.59), with or without a Run to finish:
 * it refuses every newer client with `host_upgrade_pending` until it drains, as those releases do
 * (`negotiateLocalSessionProtocol`). It is a stand-in that answers as they do, not their code.
 */
function listenReleasedHost(
  endpoint: string,
  offered: unknown[],
  revision: number,
  blockingRuns: readonly (typeof LIVE_RUN)[],
) {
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
            hostInstanceId: `host-revision-${String(revision)}`,
            supportedRevisions: [revision],
            blockingRuns,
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

describe('Meeting a released Host during an update (ADR 0079)', () => {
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

  it.each([
    [33, 'beta.52', [LIVE_RUN]],
    [33, 'beta.52', []],
    [34, 'beta.53', [LIVE_RUN]],
    [34, 'beta.53', []],
    [35, 'beta.54', [LIVE_RUN]],
    [35, 'beta.54', []],
    [36, 'beta.55', [LIVE_RUN]],
    [36, 'beta.55', []],
    [37, 'beta.56', [LIVE_RUN]],
    [37, 'beta.56', []],
    [38, 'beta.57', [LIVE_RUN]],
    [38, 'beta.57', []],
    // Revision 39 shipped in no release: beta.58 went from 38 to 40.
    [40, 'beta.58', [LIVE_RUN]],
    [40, 'beta.58', []],
    [41, 'beta.59', [LIVE_RUN]],
    [41, 'beta.59', []],
    // Revision 43 shipped in beta.61, without the review diff channels that revision 47 added.
    [43, 'beta.61', [LIVE_RUN]],
    [43, 'beta.61', []],
  ] as const)(
    'waits for a revision-%i Host (%s, Runs %j) to drain, then launches a revision-48 Host',
    async (revision, _release, blockingRuns) => {
      const offered: unknown[] = []
      const oldHost = await listenReleasedHost(paths.endpoint, offered, revision, blockingRuns)
      const launch = vi.fn(async () => {
        replacement = await listenLocalSessionServer(paths.endpoint, {
          hostInstanceId: 'host-current',
          eventHub: new SessionHostEventHub({ hostInstanceId: 'host-current' }),
          liveness: new SessionHostLiveness({
            idleGracePeriodMs: 60_000,
            requestShutdown: vi.fn(),
          }),
          authenticate: async () => ({ callerId: 'gui:local-user' }),
          dispatch: async () => ({}),
        })
        return { hasEnded: () => false }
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
          tryAcquireOwnership: async (targetPath) => ({
            targetPath,
            release: async () => undefined,
          }),
          launch,
          now: Date.now,
          wait: (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
          refreshPaths: async (current) => current,
        },
      )

      expect(offered).toEqual([expect.objectContaining({ supportedRevisions: [48] })])
      expect(onUpgradePending).toHaveBeenCalledOnce()
      expect(launch).toHaveBeenCalledOnce()
      expect(negotiation).toMatchObject({
        accepted: true,
        revision: 48,
        hostInstanceId: 'host-current',
        capabilities: expect.arrayContaining([
          'host:machine-work-v1',
          'sessions:report-wake-v1',
          'host-ui:pull-requests-page-v1',
          'host-ui:issues-v1',
          'host-ui:repository-clone-v1',
          'host-ui:repository-clone-background-v1',
          'host-ui:repository-publish-v1',
          'host-ui:git-review-v1',
          'host-ui:issue-work-on-v1',
        ]),
      })
    },
  )
})
