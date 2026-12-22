import { EventEmitter } from 'node:events'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChildScriptProcess } from '../adapters/process-entries/child-script-launcher'
import {
  defaultSessionEmbeddingModel,
  SESSION_EMBEDDING_MODEL,
  SESSION_EMBEDDING_MODEL_FILES,
} from '../adapters/multilingual-e5-session-embedding-model'
import type { SessionEmbeddingJob } from '../adapters/session-embedding-job'
import { SESSION_EMBEDDING_MODEL_DOWNLOAD_DIRECTORY } from '../session-embedding-model-setup'
import { runSessionHost, type SessionHostProcessShell } from '../session-host-run'
import { bindHostShellIdentityForTest } from '../test-support/host-shell-bindings'
import {
  fileInfo,
  fileSystemFailure,
  installFileSystemOverrides,
  restoreNodePlatformServices,
} from '../test-support/platform-file-system'

const mocks = vi.hoisted(() => {
  const spawnedJobs: SessionEmbeddingJob[] = []
  return {
    spawnedJobs,
    beforeStartHost: vi.fn(async () => undefined),
  }
})

vi.mock('../adapters/process-entries/child-script-launcher', () => ({
  spawnChildScript: (_entry: string, job: SessionEmbeddingJob) => {
    mocks.spawnedJobs.push(job)
    const events = new EventEmitter()
    const child = fromPartial<ChildScriptProcess>({
      on: (event: string, listener: (...args: unknown[]) => void) => {
        events.on(event, listener)
        return child
      },
      send: (
        message: { readonly id: number; readonly texts: readonly string[] },
        callback?: (error: Error | null) => void,
      ) => {
        callback?.(null)
        const data = new Float32Array(message.texts.length * SESSION_EMBEDDING_MODEL.dimensions)
        queueMicrotask(() =>
          events.emit('message', {
            type: 'result',
            id: message.id,
            dims: [message.texts.length, SESSION_EMBEDDING_MODEL.dimensions],
            data,
          }),
        )
        return true
      },
      kill: () => true,
      disconnect: () => undefined,
    })
    return child
  },
}))
vi.mock('../adapters/tool-process-groups/tool-process-group-host', () => ({
  takeOverToolProcessGroups: async () => undefined,
}))
vi.mock('../desktop-shell-environment-process', () => ({
  installDesktopShellEnvironment: () => ({ refreshed: Promise.resolve() }),
}))
vi.mock('../installer-update-channel-intent', () => ({
  applyInstallerUpdateChannelIntent: async () => null,
}))
vi.mock('../logger', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../logger')>()),
  initFileLogger: async () => undefined,
  drainFileLogger: async () => undefined,
}))
vi.mock('../runtime', () => ({
  initializeAppRuntime: async () => undefined,
  disposeAppRuntime: async () => undefined,
  runAppEffect: () => undefined,
  startSessionHostOwnedServices: () => undefined,
  startSessionHostServicesAfterListening: () => undefined,
  stopSessionHostOwnedServices: () => undefined,
}))
vi.mock('../session-host/legacy-session-writer-fence', () => ({
  withLegacySessionWriterFence: (operation: () => Promise<unknown>) => operation(),
}))
vi.mock('../session-host/local-session-paths', () => ({
  prepareLocalSessionHostPaths: async (paths: object) => paths,
  rotateLocalSessionHostEndpoint: async (paths: object) => paths,
  resolveLocalSessionHostPaths: ({ userDataRoot }: { readonly userDataRoot: string }) => ({
    stateRoot: path.join(userDataRoot, 'session-host'),
    legacyDatabasePath: path.join(userDataRoot, 'legacy.sqlite'),
    databasePath: path.join(userDataRoot, 'session-host.sqlite'),
    recoveryDatabasePath: path.join(userDataRoot, 'recovery.sqlite'),
    credentialPath: path.join(userDataRoot, 'credential'),
    endpoint: path.join(userDataRoot, 'session-host.sock'),
    endpointDirectory: userDataRoot,
    endpointCapabilityPath: null,
  }),
}))
vi.mock('../session-host/session-host-bootstrap', () => ({
  startAppSessionHost: async () => {
    await mocks.beforeStartHost()
    return {
      liveness: { ownerCount: () => 1, hasAcceptedClient: () => true },
      stop: async () => undefined,
      waitUntilStopped: async () => undefined,
    }
  },
}))
vi.mock('../session-host/session-host-cutover', () => ({
  sessionHostTargetExists: async () => true,
  sessionHostSourceExists: async () => false,
  runSessionHostCutover: async () => undefined,
}))
vi.mock('../session-host/session-host-ownership', () => ({
  acquireSessionHostOwnership: async () => ({
    targetPath: '/tmp/openwaggle-profile/session-host.sqlite',
    release: async () => undefined,
  }),
  isSessionHostOwnershipHeld: () => false,
}))
vi.mock('../store/settings', () => ({ initializeSettingsStore: async () => undefined }))
vi.mock('../usage-statistics/usage-statistics-recorder', () => ({
  configureUsageStatisticsHostRecorder: () => undefined,
  flushUsageStatistics: async () => undefined,
}))

function createShell(onExit: (code: number) => void) {
  return {
    exit: onExit,
    onQuitSignal: () => () => undefined,
    errorReporting: {
      start: () => undefined,
      reportStartupFailure: () => undefined,
      flush: async () => undefined,
    },
  } satisfies SessionHostProcessShell
}

describe('runSessionHost embedding model configuration (regression #690)', () => {
  let root = ''
  let releaseDownloadHold: (() => void) | undefined

  beforeEach(async () => {
    mocks.spawnedJobs.length = 0
    mocks.beforeStartHost.mockReset().mockResolvedValue(undefined)
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-host-embedding-setup-'))
    // Block network downloads during availability() probes in unit tests.
    releaseDownloadHold = defaultSessionEmbeddingModel.holdDownloadsWith(() => {
      throw new Error('blocked in unit test')
    })
  })

  afterEach(async () => {
    defaultSessionEmbeddingModel.dispose()
    releaseDownloadHold?.()
    restoreNodePlatformServices()
    await fs.rm(root, { recursive: true, force: true })
  })

  it('configures defaultSessionEmbeddingModel so missing files are not falsely reported as ready', async () => {
    const userData = path.join(root, 'user-data')
    const appRoot = path.join(root, 'install', 'app')
    bindHostShellIdentityForTest({
      isPackaged: true,
      appRoot,
      userData: () => userData,
    })
    installFileSystemOverrides({ exists: () => Effect.succeed(true) })

    let observedAvailability: Awaited<
      ReturnType<typeof defaultSessionEmbeddingModel.availability>
    > | null = null
    mocks.beforeStartHost.mockImplementationOnce(async () => {
      // Wait for the background download that availability() triggers to be refused by the test
      // hold before afterEach releases the hold and removes the temporary directory.
      const refused = Promise.withResolvers<void>()
      const stopListening = defaultSessionEmbeddingModel.onAvailabilityChange((availability) => {
        if (availability.state === 'failed') refused.resolve()
      })
      try {
        observedAvailability = await defaultSessionEmbeddingModel.availability()
        await refused.promise
      } finally {
        stopListening()
      }
    })

    const exit = vi.fn()
    await runSessionHost(createShell(exit))

    expect(exit).toHaveBeenCalledWith(0)
    expect(observedAvailability).toEqual({ state: 'missing' })
  })

  it('passes localModelPath under userData and allowRemoteModels: false to the embedding child', async () => {
    const userData = path.join(root, 'user-data')
    const appRoot = path.join(root, 'install', 'app')
    const expectedLocalModelPath = path.join(
      userData,
      ...SESSION_EMBEDDING_MODEL_DOWNLOAD_DIRECTORY,
      SESSION_EMBEDDING_MODEL.revision,
    )
    const modelDir = path.join(expectedLocalModelPath, ...SESSION_EMBEDDING_MODEL.id.split('/'))
    const pinnedSizes = new Map<string, number>([
      [path.join(modelDir, 'openwaggle-model-manifest.json'), 128],
      ...SESSION_EMBEDDING_MODEL_FILES.map(
        (file) => [path.join(modelDir, file.path), file.bytes] as const,
      ),
    ])

    bindHostShellIdentityForTest({
      isPackaged: true,
      appRoot,
      userData: () => userData,
    })
    installFileSystemOverrides({
      exists: () => Effect.succeed(true),
      stat: (target) => {
        const size = pinnedSizes.get(target)
        return size === undefined
          ? Effect.fail(fileSystemFailure('NotFound', 'stat', { path: target, code: 'ENOENT' }))
          : Effect.succeed(fileInfo('File', size))
      },
    })

    mocks.beforeStartHost.mockImplementationOnce(async () => {
      expect(await defaultSessionEmbeddingModel.availability()).toEqual({ state: 'ready' })
      await defaultSessionEmbeddingModel.embedQueries(['semantic search query'])
    })

    const exit = vi.fn()
    await runSessionHost(createShell(exit))

    expect(exit).toHaveBeenCalledWith(0)
    expect(mocks.spawnedJobs).toHaveLength(1)
    expect(mocks.spawnedJobs[0]).toMatchObject({
      modelId: SESSION_EMBEDDING_MODEL.id,
      revision: SESSION_EMBEDDING_MODEL.revision,
      localModelPath: expectedLocalModelPath,
      allowRemoteModels: false,
    })
  })
})
