import { fromPartial } from '@total-typescript/shoehorn'
import { SessionId } from '@shared/types/brand'
import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import { CLONE_OPENING_SESSION_MESSAGE } from '@shared/types/repository-clone'
import { DEFAULT_SETTINGS, type Settings } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as Layer from 'effect/Layer'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChangeRequestPageBackend } from '../../services/source-control/change-request-page-backend'
import { SettingsService } from '../../services/settings-service'
import { ChangeRequestSessionWorkspaces } from '../../ports/change-request-session-workspaces'
import { LinkedChangeRequestRepository } from '../../ports/linked-change-request-repository'

const mocks = vi.hoisted(() => ({
  cloneRepository: vi.fn(),
  cancelRepositoryClone: vi.fn(),
  inspectCloneDestination: vi.fn(),
  isDecidedProviderHost: vi.fn(),
  requestTarget: vi.fn(),
  workOnChangeRequest: vi.fn(),
  publishSessionHostEvent: vi.fn(),
  resolveCloneSignIn: vi.fn(),
}))

vi.mock('../../services/git/repository-clone', () => ({
  cloneRepository: mocks.cloneRepository,
  cancelRepositoryClone: mocks.cancelRepositoryClone,
  forgetEarlyCloneCancellation: vi.fn(),
}))
vi.mock('../../services/git/repository-clone-inspect', () => ({
  inspectCloneDestination: mocks.inspectCloneDestination,
}))
vi.mock('../../services/git/repository-clone-failure', () => ({
  resolveCloneSignIn: mocks.resolveCloneSignIn,
}))
vi.mock('../../services/source-control/provider-token-check', () => ({
  isDecidedProviderHost: mocks.isDecidedProviderHost,
}))
vi.mock('../../services/source-control/change-request-url-target', () => ({
  requestTarget: mocks.requestTarget,
}))
vi.mock('../change-request-work-on', () => ({
  workOnChangeRequest: mocks.workOnChangeRequest,
}))
vi.mock('../../session-host/session-host-events', () => ({
  publishSessionHostEvent: mocks.publishSessionHostEvent,
}))
vi.mock('../../adapters/filesystem/real-path-as-stored', () => ({
  realPathAsStored: (target: string) => Effect.succeed(target),
}))

const { runRepositoryCloneOperation } = await import('../change-request-clone-and-work-on')

const REPO: SourceControlRepositoryIdentity = {
  provider: 'github',
  host: 'github.com',
  owner: 'acme',
  repository: 'widgets',
}

function makeTestLayers() {
  let settings: Settings = { ...DEFAULT_SETTINGS, recentProjects: ['/work/other'] }
  const settingsLayer = Layer.succeed(
    SettingsService,
    fromPartial<SettingsService['Service']>({
      get: () => Effect.succeed(settings),
      update: (patch: Partial<Settings>) =>
        Effect.sync(() => {
          settings = { ...settings, ...patch }
          return settings
        }),
    }),
  )
  const workspacesLayer = Layer.succeed(
    ChangeRequestSessionWorkspaces,
    fromPartial<ChangeRequestSessionWorkspaces['Service']>({}),
  )
  const linkedLayer = Layer.succeed(
    LinkedChangeRequestRepository,
    fromPartial<LinkedChangeRequestRepository['Service']>({}),
  )
  return {
    layer: Layer.mergeAll(settingsLayer, workspacesLayer, linkedLayer),
    readSettings: () => settings,
  }
}

function makeBackend(forgetProject = vi.fn()) {
  return fromPartial<ChangeRequestPageBackend>({
    service: vi.fn(),
    access: vi.fn(() => fromPartial({})),
    hosts: vi.fn(async () => []),
    projects: vi.fn(async () => []),
    projectOf: vi.fn(async () => null),
    forgetProject,
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.isDecidedProviderHost.mockResolvedValue(true)
  mocks.requestTarget.mockResolvedValue({ repository: REPO, number: 7 })
  mocks.resolveCloneSignIn.mockResolvedValue({
    credential: null,
    credentialLabel: null,
    missingHint: null,
  })
})

describe('runRepositoryCloneOperation orchestration', () => {
  it('refuses unconfigured hosts before calling cloneRepository or credentials', async () => {
    mocks.isDecidedProviderHost.mockResolvedValue(false)
    const { layer } = makeTestLayers()
    const result = await Effect.runPromise(
      runRepositoryCloneOperation(
        {
          action: 'clone',
          operationId: 'op-untrusted',
          parentDirectory: '/work',
          folderName: 'widgets',
          repository: { ...REPO, host: 'unconfigured.example.test' },
        },
        makeBackend(),
      ).pipe(Effect.provide(layer)),
    )

    expect(result).toMatchObject({ ok: false, code: 'no-access' })
    expect(mocks.cloneRepository).not.toHaveBeenCalled()
    expect(mocks.resolveCloneSignIn).not.toHaveBeenCalled()
  })

  it('refuses clone-and-work-on when operation.repository does not match operation.url', async () => {
    mocks.requestTarget.mockResolvedValue({
      repository: { ...REPO, owner: 'other-org', repository: 'other-repo' },
      number: 7,
    })
    const { layer } = makeTestLayers()
    const result = await Effect.runPromise(
      runRepositoryCloneOperation(
        {
          action: 'clone-and-work-on',
          operationId: 'op-mismatch',
          url: 'https://github.com/other-org/other-repo/pull/7',
          parentDirectory: '/work',
          folderName: 'widgets',
          repository: REPO,
        },
        makeBackend(),
      ).pipe(Effect.provide(layer)),
    )

    expect(result).toMatchObject({
      status: 'clone-failed',
      code: 'invalid-destination',
      message: expect.stringContaining('does not match'),
    })
    expect(mocks.cloneRepository).not.toHaveBeenCalled()
  })

  it('forwards Effect fiber interruption to cancelRepositoryClone', async () => {
    const started = Promise.withResolvers<void>()
    let finishClone: (value: unknown) => void = () => undefined
    mocks.cloneRepository.mockImplementation(
      () =>
        new Promise((resolve) => {
          started.resolve()
          finishClone = resolve
        }),
    )
    const { layer } = makeTestLayers()
    const fiber = Effect.runFork(
      runRepositoryCloneOperation(
        {
          action: 'clone',
          operationId: 'op-interrupt',
          parentDirectory: '/work',
          folderName: 'widgets',
          repository: REPO,
        },
        makeBackend(),
      ).pipe(Effect.provide(layer)),
    )
    await started.promise
    const interrupt = Effect.runPromise(Fiber.interrupt(fiber))
    finishClone({ ok: false, code: 'cancelled', message: 'Clone cancelled.' })
    await interrupt

    expect(mocks.cancelRepositoryClone).toHaveBeenCalledWith('op-interrupt')
  })

  it('clones, registers project, forgets catalogue, publishes opening-session progress, and delegates to workOnChangeRequest', async () => {
    mocks.cloneRepository.mockResolvedValue({
      ok: true,
      projectPath: '/work/widgets',
      cloned: true,
    })
    mocks.workOnChangeRequest.mockReturnValue(
      Effect.succeed({
        status: 'started',
        sessionId: SessionId('session-9'),
        projectPath: '/work/widgets',
        branch: 'feat/clone',
        pushesToRequest: true,
      }),
    )
    const forgetProject = vi.fn()
    const { layer, readSettings } = makeTestLayers()

    const result = await Effect.runPromise(
      runRepositoryCloneOperation(
        {
          action: 'clone-and-work-on',
          operationId: 'op-ok',
          url: 'https://github.com/acme/widgets/pull/7',
          parentDirectory: '/work',
          folderName: 'widgets',
          repository: REPO,
        },
        makeBackend(forgetProject),
      ).pipe(Effect.provide(layer)),
    )

    expect(result).toEqual({
      status: 'started',
      sessionId: SessionId('session-9'),
      projectPath: '/work/widgets',
      branch: 'feat/clone',
      pushesToRequest: true,
    })
    expect(readSettings().lastCloneParentDirectory).toBe('/work')
    expect(readSettings().recentProjects[0]).toBe('/work/widgets')
    expect(forgetProject).toHaveBeenCalledWith('/work/widgets')
    expect(mocks.publishSessionHostEvent).toHaveBeenCalledWith({
      kind: 'repository-clone-progress',
      progress: {
        operationId: 'op-ok',
        phase: 'checking-out',
        percent: 100,
        message: CLONE_OPENING_SESSION_MESSAGE,
      },
    })
    expect(mocks.workOnChangeRequest).toHaveBeenCalledWith(
      'https://github.com/acme/widgets/pull/7',
      expect.anything(),
      expect.objectContaining({ gitSignIn: expect.any(Function) }),
    )
  })
})
