import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import {
  LOCAL_SESSION_CAPABILITIES,
  LOCAL_SESSION_CURRENT_REVISION,
  LOCAL_SESSION_PROTOCOL_NAME,
} from '@shared/types/local-session-protocol'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { sessionHostLaunchClaimPath } from '../../boot/session-host-layout'
import { HOST_LAUNCH_CLAIM_MS, makeHostLaunchClaims } from '../host-launch-claim'
import {
  ensureLocalSessionHost,
  type LocalSessionHostLauncherDependencies,
} from '../local-session-host-launcher'
import { acquireSessionHostOwnership, type SessionHostOwnership } from '../session-host-ownership'

/** How long a launched Host loads before it takes the profile: an AppImage mount and 10 MB of JS. */
const HOST_BOOT_MS = 400
/** How long the Host that owns the profile takes, after that, to listen. */
const HOST_START_MS = 50
const APP_PID = 1001
const CLI_PID = 1002

/*
 * PR #640 CI QA: a CLI started while the desktop app's Host was still loading found no socket and
 * no owner, launched a second Host through its own AppImage mount, and that Host found the profile
 * owned and exited ("Another Session Host owns this profile").
 */
describe("a client that starts while another process's Host launch is under way", () => {
  let root = ''
  const owners: SessionHostOwnership[] = []

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-launch-claim-'))
  })

  afterEach(async () => {
    await Promise.all(owners.splice(0).map((owner) => owner.release()))
    await fs.rm(root, { recursive: true, force: true })
  })

  function profile() {
    return {
      stateRoot: root,
      legacyDatabasePath: path.join(root, 'legacy.sqlite'),
      databasePath: path.join(root, 'host.sqlite'),
      recoveryDatabasePath: path.join(root, 'recovery.sqlite'),
      credentialPath: path.join(root, 'credential'),
      endpoint: path.join(root, 'host.sock'),
      endpointDirectory: root,
      endpointCapabilityPath: null,
    }
  }

  /**
   * One profile's Hosts, as two client processes (the app and a CLI) see and launch them. A
   * launched Host loads until `hostLoaded` settles, then takes the profile or exits finding it
   * owned.
   */
  function simulatedProfile(
    databasePath: string,
    livePids: ReadonlySet<number>,
    hostLoaded: () => Promise<unknown> = () => delay(HOST_BOOT_MS),
  ) {
    const launches: number[] = []
    const outcomes: string[] = []
    let listening = false
    const client = (
      pid: number,
      events: { readonly onLaunch?: () => void; readonly onWait?: () => void } = {},
    ) => {
      const dependencies: LocalSessionHostLauncherDependencies = {
        canConnect: async () => listening,
        probe: async () => ({
          accepted: true as const,
          protocol: LOCAL_SESSION_PROTOCOL_NAME,
          revision: LOCAL_SESSION_CURRENT_REVISION,
          hostInstanceId: 'host-current',
          capabilities: LOCAL_SESSION_CAPABILITIES,
        }),
        tryAcquireOwnership: async (candidate) =>
          acquireSessionHostOwnership(candidate, { timeoutMs: 0 }).catch((error: unknown) => {
            if (error instanceof Error && 'code' in error && error.code === 'ELOCKED') return null
            throw error
          }),
        launch: () => {
          launches.push(pid)
          events.onLaunch?.()
          // A detached Host: it loads, then takes the profile or exits finding it owned.
          void hostLoaded()
            .then(() => acquireSessionHostOwnership(databasePath, { timeoutMs: 0 }))
            .then(async (ownership) => {
              owners.push(ownership)
              await delay(HOST_START_MS)
              listening = true
              outcomes.push('listening')
            })
            .catch(() => outcomes.push('found the profile owned and exited'))
        },
        now: () => performance.now(),
        wait: (milliseconds) => {
          events.onWait?.()
          return delay(milliseconds)
        },
        refreshPaths: async (candidate) => candidate,
        launchClaims: makeHostLaunchClaims({ pid, isProcessAlive: (id) => livePids.has(id) }),
      }
      return {
        paths: profile(),
        clientKind: 'gui' as const,
        clientVersion: 'current',
        dependencies,
      }
    }
    return { client, launches, outcomes }
  }

  it('waits for that Host and connects once it listens, launching none', async () => {
    // The app's Host loads until the CLI has judged the profile: it waits (for the app's claim)
    // or it launches a Host of its own. No clock orders the two clients.
    const cliJudged = Promise.withResolvers<void>()
    const hosts = simulatedProfile(
      profile().databasePath,
      new Set([APP_PID, CLI_PID]),
      () => cliJudged.promise,
    )
    const app = hosts.client(APP_PID)
    const cli = hosts.client(CLI_PID, {
      onWait: () => cliJudged.resolve(),
      onLaunch: () => cliJudged.resolve(),
    })

    const appStarted = ensureLocalSessionHost(app, app.dependencies)
    // The CLI starts once the app has claimed the launch, while its Host still loads.
    await vi.waitFor(() => fs.access(sessionHostLaunchClaimPath(root)), {
      interval: 5,
      timeout: 10_000,
    })
    await Promise.all([appStarted, ensureLocalSessionHost(cli, cli.dependencies)])

    expect(hosts.launches).toEqual([APP_PID])
    expect(hosts.outcomes).toEqual(['listening'])
    // The app's claim is gone once its Host answered.
    await expect(fs.access(sessionHostLaunchClaimPath(root))).rejects.toThrow()
  })

  it.each([
    ['whose process is gone', new Set([CLI_PID]), 0],
    ['older than a launch takes', new Set([APP_PID, CLI_PID]), HOST_LAUNCH_CLAIM_MS + 1_000],
  ])('launches past a claim %s', async (_case, livePids, ageMs) => {
    const claimPath = sessionHostLaunchClaimPath(root)
    await fs.writeFile(claimPath, `${String(APP_PID)}\n`)
    const writtenAt = new Date(Date.now() - ageMs)
    await fs.utimes(claimPath, writtenAt, writtenAt)
    const hosts = simulatedProfile(profile().databasePath, livePids)
    const cli = hosts.client(CLI_PID)

    await ensureLocalSessionHost(cli, cli.dependencies)

    expect(hosts.launches).toEqual([CLI_PID])
    expect(hosts.outcomes).toEqual(['listening'])
  })
})

describe("a profile's launch claim", () => {
  let root = ''

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-launch-claim-'))
  })

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true })
  })

  it("is this process's own to launch past", async () => {
    const live = new Set([APP_PID, CLI_PID])
    const app = makeHostLaunchClaims({ pid: APP_PID, isProcessAlive: (id) => live.has(id) })
    const cli = makeHostLaunchClaims({ pid: CLI_PID, isProcessAlive: (id) => live.has(id) })
    const stateRoot = path.join(root, 'session-host')

    const token = await app.claim(stateRoot)

    await expect(app.launchingElsewhere(stateRoot)).resolves.toBe(false)
    await expect(cli.launchingElsewhere(stateRoot)).resolves.toBe(true)
    await app.release(stateRoot, token ?? '')
    await expect(cli.launchingElsewhere(stateRoot)).resolves.toBe(false)
  })

  // Review 5 of PR #640: a release judged a claim by its process id alone.
  it('is released only by the launch that wrote it', async () => {
    const live = new Set([APP_PID, CLI_PID])
    const bootShim = makeHostLaunchClaims({ pid: APP_PID, isProcessAlive: (id) => live.has(id) })
    // Another launch of the same process: ensureLocalSessionHost's, whose finally releases.
    const sameProcess = makeHostLaunchClaims({ pid: APP_PID, isProcessAlive: (id) => live.has(id) })
    const cli = makeHostLaunchClaims({ pid: CLI_PID, isProcessAlive: (id) => live.has(id) })
    const stateRoot = path.join(root, 'session-host')
    const bootToken = await bootShim.claim(stateRoot)

    await sameProcess.release(stateRoot, 'a token of its own')
    await expect(cli.launchingElsewhere(stateRoot)).resolves.toBe(true)

    // A claim another process wrote over this one stays when this one is released.
    const cliToken = await cli.claim(stateRoot)
    await bootShim.release(stateRoot, bootToken ?? '')
    await expect(bootShim.launchingElsewhere(stateRoot)).resolves.toBe(true)
    await cli.release(stateRoot, cliToken ?? '')
    await expect(bootShim.launchingElsewhere(stateRoot)).resolves.toBe(false)
  })
})
