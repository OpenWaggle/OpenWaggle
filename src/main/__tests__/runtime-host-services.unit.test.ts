import { fromPartial } from '@total-typescript/shoehorn'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as TestClock from 'effect/testing/TestClock'
import { describe, expect, it, vi } from 'vitest'

const started = vi.hoisted(() => {
  const names: string[] = []
  return names
})

function recorded(name: string) {
  return Effect.sync(() => {
    started.push(name)
  })
}

vi.mock('../session-host/session-tool-gateway-installer', () => ({
  installAppSessionToolGateway: recorded('tool gateway'),
}))
vi.mock('../application/session-export-recovery', () => ({
  runSessionExportRecoveryBackground: recorded('export recovery'),
}))
vi.mock('../adapters/session-scratch-sweep-background', () => ({
  runSessionScratchSweepBackground: recorded('scratch sweep'),
}))
vi.mock('../session-host/parallel-waggle-background', () => ({
  runParallelWaggleBackground: recorded('parallel waggle groups'),
}))
vi.mock('../session-host/change-request-watch-installer', () => ({
  runChangeRequestWatchesBackground: recorded('change request watches'),
}))
vi.mock('../session-host/change-request-page-sources', () => ({
  installChangeRequestPageSources: recorded('change request page sources'),
}))
vi.mock('../session-host/scheduled-task-scheduler', () => ({
  runScheduledTaskSchedulerBackground: recorded('scheduled tasks'),
}))
vi.mock('../application/follow-up-edit-hold-expiry', () => ({
  runFollowUpEditHoldExpiryBackground: recorded('follow-up edit hold expiry'),
}))
vi.mock('../application/pi-session-discovery', () => ({
  runPiSessionDiscoveryBackground: () => recorded('pi session discovery'),
}))
vi.mock('../adapters/session-semantic-discovery-background', () => ({
  installSessionModelDownloadHold: recorded('model download hold'),
  runSessionSemanticDiscoveryBackground: recorded('semantic discovery'),
}))
vi.mock('../store/session-details/snapshot-transcript-term-projection', () => ({
  runTranscriptTermRepairBackground: recorded('transcript term repair'),
}))
vi.mock('../auth/provider-sign-in-operations', () => ({
  runProviderSignInChecksBackground: recorded('provider sign-in checks'),
}))
vi.mock('../application/extension-trusted-main-activation-service', () => ({
  activateTrustedMainExtensionsForActiveProjectSafely: () => recorded('trusted extensions'),
}))

vi.mock('../adapters/sqlite-wal-checkpoint-background', () => ({
  runWalCheckpointBackground: () => recorded('wal checkpoints'),
}))
vi.mock('../adapters/sqlite-legacy-provider-rename-migration', () => ({
  migrateLegacyProviderReferences: recorded('provider references'),
}))
vi.mock('../adapters/sqlite-project-default-model-clean-slate', () => ({
  clearImplicitProjectDefaultModels: recorded('project default model clean slate'),
}))
vi.mock('../adapters/pi/mcp/openwaggle-mcp-migration', () => ({
  migrateOpenWaggleMcpFilesAtHostStart: async () => {
    started.push('mcp files')
  },
  migrateOpenWaggleMcpSignInsAfterHostStart: async () => {
    started.push('mcp sign-ins')
  },
  stopOpenWaggleMcpSignInMigration: async () => {
    started.push('mcp sign-ins stopped')
  },
}))
vi.mock('../adapters/pi/pi-legacy-provider-credentials', () => ({
  migrateLegacyProviderCredentialsOnHostStart: recorded('provider credentials'),
}))

const {
  BACKGROUND_INDEXING_START_DELAY,
  startHostBackgroundServices,
  startHostServicesAfterListening,
  startHostServicesOnceListening,
  stopHostServicesAfterListening,
} = await import('../runtime-host-services')

/** The mocked services need none of the Host's real dependencies. */
function noServices<R>() {
  return fromPartial<Context.Context<R>>(Context.empty())
}

describe('Host background services', () => {
  it('runs only what clients depend on before the Host listens (A-F8)', async () => {
    started.length = 0
    const services = noServices<Effect.Services<ReturnType<typeof startHostBackgroundServices>>>()
    await Effect.runPromise(
      Effect.scoped(
        startHostBackgroundServices().pipe(
          Effect.tap(() => Effect.yieldNow),
          Effect.provide(services),
        ),
      ),
    )

    expect(started).toContain('tool gateway')
    // Releases Follow-up edit holds whose lease ran out so their queues deliver again (ADR 0044).
    expect(started).toContain('follow-up edit hold expiry')
    // Carries stored model references and credentials across Pi 1.0.3's Azure provider rename
    // before any service resolves them.
    expect(started.indexOf('provider references')).toBeLessThan(started.indexOf('tool gateway'))
    expect(started.indexOf('provider credentials')).toBeLessThan(started.indexOf('tool gateway'))
    // Drops the per-project picks remembered before ADR 0074 before any Session resolves a default.
    expect(started.indexOf('project default model clean slate')).toBeGreaterThanOrEqual(0)
    expect(started.indexOf('project default model clean slate')).toBeLessThan(
      started.indexOf('tool gateway'),
    )
    // Migrates pre-ADR-0051 MCP files before Settings, the CLI, or a Run reads them.
    expect(started.indexOf('mcp files')).toBeGreaterThanOrEqual(0)
    expect(started.indexOf('mcp files')).toBeLessThan(started.indexOf('tool gateway'))
    // WAL checkpoints leave the Host's event loop; their worker start is forked, not awaited.
    expect(started).toContain('wal checkpoints')
    // A readiness read in a CLI-spawned Host's first seconds starts the model download, which must
    // hold the Host; the semantic indexer that once installed the hold starts only after 5 s.
    expect(started).toContain('model download hold')
    // A window's first Pull requests page read needs its projects and its change event (ADR 0108).
    expect(started).toContain('change request page sources')
    // Work no client request needs waits until the Host listens.
    expect(started).not.toContain('export recovery')
    expect(started).not.toContain('scratch sweep')
    expect(started).not.toContain('scheduled tasks')
    expect(started).not.toContain('change request watches')
    expect(started).not.toContain('trusted extensions')
    expect(started).not.toContain('pi session discovery')
    expect(started).not.toContain('provider sign-in checks')
    expect(started).not.toContain('transcript term repair')
    // The indexers stalled a 20k-node profile's Host for 6-11 s before it listened.
    expect(started).not.toContain('semantic discovery')
    // Old MCP sign-ins read the keychain, which can stall for minutes: not part of Host start.
    expect(started).not.toContain('mcp sign-ins')
  })

  it('starts the deferrable Host services once the Host listens', async () => {
    started.length = 0
    const services =
      noServices<Effect.Services<ReturnType<typeof startHostServicesOnceListening>>>()
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          yield* startHostServicesOnceListening({
            createDiscoveredSession: () => Effect.succeed(null),
          })
          yield* Effect.yieldNow
          // Removes scratch directories of Sessions deleted or archived while no Host ran (ADR 0042).
          expect(started).toContain('scratch sweep')
          expect(started).toContain('export recovery')
          // Fires due Scheduled tasks and holds the Host open while one is enabled (ADR 0057).
          expect(started).toContain('scheduled tasks')
          // Polls watched change requests; a wake starts a Run, which uses the tool gateway. The
          // Host's bundles load it here, and the standalone commands' never do.
          expect(started.indexOf('change request watches')).toBeGreaterThan(
            started.indexOf('scheduled tasks'),
          )
          // Finishes a Parallel Waggle fan-out a stopped Host left, and keeps its groups current.
          expect(started).toContain('parallel waggle groups')
          // Lists `pi` CLI sessions created in OpenWaggle projects (ADR 0051).
          expect(started).toContain('pi session discovery')
          // Expired provider sign-ins are checked in the Host, not the window (ADR 0079).
          expect(started).toContain('provider sign-in checks')
          // Trusted-main extensions run user code, for as long as it takes.
          expect(started.at(-1)).toBe('trusted extensions')
          // The window's first requests after it attaches come before the indexers.
          expect(started).not.toContain('semantic discovery')
          expect(started).not.toContain('transcript term repair')
          yield* TestClock.adjust(BACKGROUND_INDEXING_START_DELAY)
          yield* Effect.yieldNow
          expect(started).toContain('semantic discovery')
          expect(started).toContain('transcript term repair')
        }),
      ).pipe(Effect.provide(services), Effect.provide(TestClock.layer())),
    )
  })

  it('migrates old MCP sign-ins once the Host serves clients', async () => {
    started.length = 0

    await startHostServicesAfterListening()

    expect(started).toEqual(['mcp sign-ins'])
  })

  it('stops the MCP sign-in migration at Host stop', async () => {
    started.length = 0

    await stopHostServicesAfterListening()

    expect(started).toEqual(['mcp sign-ins stopped'])
  })
})
