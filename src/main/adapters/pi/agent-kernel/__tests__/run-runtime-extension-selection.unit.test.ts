import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { RuntimeEnabledOpenWaggleExtensionPackage } from '../../openwaggle-pi-extension-selection'
import { runPiSession } from '../classic-run'
import {
  createFakePi,
  createFakeSession,
  fakeRuntimeServices,
  modelFromReference,
  PRIMARY_MODEL,
  payload,
  type RuntimeFactoryInput,
  sessionDetail,
} from './run-orchestration.test-utils'

const runMocks = vi.hoisted(() => ({
  createPiProjectModelRuntime: vi.fn(),
  createOpenWaggleAgentSessionFromServices: vi.fn(),
  createSessionListener: vi.fn(),
  createSessionManagerForSession: vi.fn(),
  disposeOpenWagglePiSession: vi.fn(),
  getPiModelAvailableThinkingLevels: vi.fn(),
  resolveSessionWorkingPath: vi.fn(),
}))

vi.mock('../../pi-provider-catalog', () => ({
  createPiProjectModelRuntime: runMocks.createPiProjectModelRuntime,
  getPiModelAvailableThinkingLevels: runMocks.getPiModelAvailableThinkingLevels,
}))

vi.mock('../../pi-session-lifecycle', () => ({
  createOpenWaggleAgentSessionFromServices: runMocks.createOpenWaggleAgentSessionFromServices,
  disposeOpenWagglePiSession: runMocks.disposeOpenWagglePiSession,
}))

vi.mock('../session-listener', () => ({
  createSessionListener: runMocks.createSessionListener,
}))

vi.mock('../session-manager', () => ({
  createSessionManagerForSession: runMocks.createSessionManagerForSession,
  resolveSessionWorkingPath: runMocks.resolveSessionWorkingPath,
  requireSessionProjectPath: runMocks.resolveSessionWorkingPath,
  sessionRootPath: runMocks.resolveSessionWorkingPath,
}))

function runtimePackage() {
  const packagePath = '/repo/.openwaggle/extensions/sample-runtime-extension'
  const scope = { kind: OPENWAGGLE_EXTENSION.SCOPE.PROJECT_KIND, projectPath: '/repo' } as const

  const result: RuntimeEnabledOpenWaggleExtensionPackage = {
    packagePath,
    extensionPackage: {
      id: 'sample-runtime-extension',
      scope,
      packagePath,
      manifestPath: `${packagePath}/${OPENWAGGLE_EXTENSION.MANIFEST_FILE}`,
      manifest: {
        manifestVersion: 1,
        id: 'sample-runtime-extension',
        name: 'Sample Runtime Extension',
        version: '1.0.0',
        sdk: { openwaggle: '>=0.1.0 <0.2.0' },
        sourceFiles: ['src/provider.js'],
        builtArtifacts: ['pi/extensions/provider.js'],
        pi: {
          resourceRoots: ['pi'],
        },
      },
      buildPlan: null,
      contentHash: 'abcdef',
      sdkCompatibility: null,
      diagnostics: [],
    },
    lifecycle: {
      extensionId: 'sample-runtime-extension',
      scope,
      enabled: true,
      trusted: true,
      grantedCapabilities: [],
      contentHash: 'abcdef',
      packageVersion: null,
      approvedBuildPlanHash: null,
      buildStatus: OPENWAGGLE_EXTENSION.BUILD_RUN_STATUS.NOT_RUN,
      buildLog: null,
      reloadStatus: OPENWAGGLE_EXTENSION.RELOAD_STATUS.SUCCEEDED,
      lastReloadedAt: 1,
      sdkRange: null,
      sdkCompatible: true,
      diagnostics: [],
      installedAt: 1,
      updatedAt: 2,
    },
  }
  return result
}

describe('Pi run OpenWaggle extension selection', () => {
  beforeEach(() => {
    runMocks.createPiProjectModelRuntime.mockReset()
    runMocks.createOpenWaggleAgentSessionFromServices.mockReset()
    runMocks.createSessionListener.mockReset()
    runMocks.createSessionManagerForSession.mockReset()
    runMocks.disposeOpenWagglePiSession.mockReset()
    runMocks.getPiModelAvailableThinkingLevels.mockReset()
    runMocks.resolveSessionWorkingPath.mockReset()
    runMocks.resolveSessionWorkingPath.mockReturnValue('/repo')
    runMocks.createSessionManagerForSession.mockReturnValue({
      buildSessionContext: () => ({ messages: [] }),
    })
    runMocks.createSessionListener.mockReturnValue(() => undefined)
    runMocks.getPiModelAvailableThinkingLevels.mockReturnValue(['off', 'medium', 'high'])
  })

  it('passes lifecycle-selected OpenWaggle runtime packages into classic runs', async () => {
    const fakePi = createFakePi()
    const session = createFakeSession(fakePi.getAgentEndHandler)
    const selectedPackage = runtimePackage()
    runMocks.createPiProjectModelRuntime.mockImplementation(async (input: RuntimeFactoryInput) => ({
      model: modelFromReference(input.modelReference),
      services: fakeRuntimeServices(),
    }))
    runMocks.createOpenWaggleAgentSessionFromServices.mockResolvedValue({ session })

    await runPiSession({
      session: sessionDetail(),
      // The kernel resolves (and births) this before calling the run functions.
      workingPath: '/repo',
      runId: 'run-with-runtime-extension',
      payload: payload('Run with extension'),
      model: PRIMARY_MODEL,
      signal: new AbortController().signal,
      onEvent: vi.fn(),
      enabledOpenWaggleExtensionPackages: [selectedPackage],
      recordOpenWaggleExtensionRuntimeFailure: vi.fn(),
    })

    expect(runMocks.createPiProjectModelRuntime).toHaveBeenCalledWith(
      expect.objectContaining({
        projectPath: '/repo',
        modelReference: PRIMARY_MODEL,
        compactionThresholdPercent: 80,
        enabledOpenWaggleExtensionPackagePaths: [selectedPackage.packagePath],
        enabledOpenWaggleExtensionResourceRoots: [
          { packagePath: selectedPackage.packagePath, resourceRoot: 'pi' },
        ],
        extensionFactories: expect.any(Array),
      }),
    )
  })
})
