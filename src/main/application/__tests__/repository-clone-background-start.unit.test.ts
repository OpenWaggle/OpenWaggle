import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import type { RepositoryCloneResult } from '@shared/types/repository-clone'
import { DEFAULT_SETTINGS, type Settings } from '@shared/types/settings'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { temporaryTestDirectory } from '../../test-support/temporary-test-directory'
import { SettingsService, type SettingsServiceShape } from '../../services/settings-service'
import type { ChangeRequestPageBackend } from '../../services/source-control/change-request-page-backend'
import {
  liveBackgroundCloneTracker,
  resetLiveBackgroundCloneTrackerForTests,
  retryBackgroundClone,
  startBackgroundClone,
} from '../repository-clone-background-start'

const { cloneRepositoryMock, clonePlainUrlMock } = vi.hoisted(() => ({
  cloneRepositoryMock: vi.fn(),
  clonePlainUrlMock: vi.fn(),
}))

vi.mock('../../services/git/repository-clone', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/git/repository-clone')>()),
  cloneRepository: cloneRepositoryMock,
}))
vi.mock('../../services/git/repository-clone-plain', () => ({ clonePlainUrl: clonePlainUrlMock }))

const GITHUB_REPO: SourceControlRepositoryIdentity = {
  provider: 'github',
  host: 'github.com',
  owner: 'acme',
  repository: 'widgets',
}

function makeSettings() {
  let state: Settings = { ...DEFAULT_SETTINGS }
  const service: SettingsServiceShape = {
    get: () => Effect.succeed(state),
    update: (partial) =>
      Effect.sync(() => {
        state = { ...state, ...partial }
      }),
    initialize: () => Effect.succeed(state),
    flushForTests: () => Effect.void,
  }
  return { service, read: () => state }
}

function makeBackend() {
  const forgetProject = vi.fn()
  const backend = fromPartial<ChangeRequestPageBackend>({
    access: () => ({
      read: async () => ({
        changeRequestOpenDestination: DEFAULT_SETTINGS.changeRequestOpenDestination,
        changeRequestOpenDestinationByProject: {},
        sourceControlHostProviders: { 'github.com': 'github' },
        sourceControlDetectedHostProviders: {},
        sourceControlRepositoryAccounts: {},
        sourceControlChangeRequestRepositories: {},
        sourceControlProjectDeclarations: {},
      }),
      patch: async () => undefined,
    }),
    hosts: async () => [{ provider: 'github', host: 'github.com' }],
    forgetProject,
  })
  return { backend, forgetProject }
}

function succeeds(folder: string) {
  const result: RepositoryCloneResult = { ok: true, projectPath: folder, cloned: true }
  return result
}

async function settle() {
  await vi.waitFor(() => {
    expect(liveBackgroundCloneTracker.listActive()[0]?.phase).toMatch(/done|failed|cancelled/u)
  })
}

describe('startBackgroundClone', () => {
  afterEach(() => {
    resetLiveBackgroundCloneTrackerForTests()
    cloneRepositoryMock.mockReset()
    clonePlainUrlMock.mockReset()
  })

  it('clones an unknown-host HTTPS URL as plain git and registers the folder as a project', async () => {
    const parent = await temporaryTestDirectory('ow-clone-start-')
    const { service, read } = makeSettings()
    const { backend, forgetProject } = makeBackend()
    clonePlainUrlMock.mockImplementation(async (input: { url: string }) => {
      expect(input.url).toBe('https://git.unknown.example.test/acme/widgets.git')
      return succeeds(`${parent}/widgets`)
    })

    const started = await Effect.runPromise(
      startBackgroundClone(
        {
          action: 'start-clone',
          cloneId: 'c1',
          target: { kind: 'url', url: 'https://git.unknown.example.test/acme/widgets.git' },
          parentDirectory: parent,
          folderName: 'widgets',
        },
        backend,
      ).pipe(Effect.provideService(SettingsService, service)),
    )

    expect(started).toMatchObject({ ok: true, snapshot: { cloneId: 'c1', repository: null } })
    await settle()
    expect(clonePlainUrlMock).toHaveBeenCalledOnce()
    expect(cloneRepositoryMock).not.toHaveBeenCalled()
    expect(liveBackgroundCloneTracker.listActive()[0]).toMatchObject({ phase: 'done' })
    expect(read().recentProjects[0]).toContain('widgets')
    expect(read().lastCloneParentDirectory).toBe(parent)
    expect(forgetProject).toHaveBeenCalled()
  })

  it('keeps SSH URLs on plain git even for a connected host, so no provider token is used', async () => {
    const parent = await temporaryTestDirectory('ow-clone-start-')
    const { service } = makeSettings()
    const { backend } = makeBackend()
    clonePlainUrlMock.mockResolvedValue(succeeds(`${parent}/widgets`))

    await Effect.runPromise(
      startBackgroundClone(
        {
          action: 'start-clone',
          target: { kind: 'url', url: 'git@github.com:acme/widgets.git' },
          parentDirectory: parent,
          folderName: 'widgets',
        },
        backend,
      ).pipe(Effect.provideService(SettingsService, service)),
    )

    await settle()
    expect(clonePlainUrlMock).toHaveBeenCalledOnce()
    expect(cloneRepositoryMock).not.toHaveBeenCalled()
  })

  it('uses the provider clone for an HTTPS URL on a connected host', async () => {
    const parent = await temporaryTestDirectory('ow-clone-start-')
    const { service } = makeSettings()
    const { backend } = makeBackend()
    cloneRepositoryMock.mockResolvedValue(succeeds(`${parent}/widgets`))

    const started = await Effect.runPromise(
      startBackgroundClone(
        {
          action: 'start-clone',
          target: { kind: 'url', url: 'https://github.com/acme/widgets.git' },
          parentDirectory: parent,
          folderName: 'widgets',
        },
        backend,
      ).pipe(Effect.provideService(SettingsService, service)),
    )

    expect(started).toMatchObject({ ok: true, snapshot: { repository: GITHUB_REPO } })
    await settle()
    expect(cloneRepositoryMock).toHaveBeenCalledOnce()
    expect(clonePlainUrlMock).not.toHaveBeenCalled()
  })

  it.each([
    'file:///tmp/evil',
    'ext::sh -c evil',
    '--upload-pack=evil',
    'http://github.com/acme/widgets.git',
  ])('refuses %s without running git', async (url) => {
    const parent = await temporaryTestDirectory('ow-clone-start-')
    const { service } = makeSettings()
    const { backend } = makeBackend()

    const result = await Effect.runPromise(
      startBackgroundClone(
        {
          action: 'start-clone',
          target: { kind: 'url', url },
          parentDirectory: parent,
          folderName: 'widgets',
        },
        backend,
      ).pipe(Effect.provideService(SettingsService, service)),
    )

    expect(result).toMatchObject({ ok: false, code: 'invalid-destination' })
    expect(clonePlainUrlMock).not.toHaveBeenCalled()
    expect(cloneRepositoryMock).not.toHaveBeenCalled()
    expect(liveBackgroundCloneTracker.listActive()).toEqual([])
  })

  it('refuses a host repository on a host that is not configured as its provider', async () => {
    const parent = await temporaryTestDirectory('ow-clone-start-')
    const { service } = makeSettings()
    const { backend } = makeBackend()

    const result = await Effect.runPromise(
      startBackgroundClone(
        {
          action: 'start-clone',
          target: {
            kind: 'host',
            repository: { ...GITHUB_REPO, host: 'git.unknown.example.test' },
          },
          parentDirectory: parent,
          folderName: 'widgets',
        },
        backend,
      ).pipe(Effect.provideService(SettingsService, service)),
    )

    expect(result).toMatchObject({ ok: false, code: 'no-access' })
    expect(cloneRepositoryMock).not.toHaveBeenCalled()
  })

  it('retries a failed clone through the same tracker entry', async () => {
    const parent = await temporaryTestDirectory('ow-clone-start-')
    const { service } = makeSettings()
    const { backend } = makeBackend()
    clonePlainUrlMock
      .mockResolvedValueOnce({ ok: false, code: 'network', message: 'Could not reach the host.' })
      .mockResolvedValueOnce(succeeds(`${parent}/widgets`))

    await Effect.runPromise(
      startBackgroundClone(
        {
          action: 'start-clone',
          cloneId: 'retry-me',
          target: { kind: 'url', url: 'https://git.unknown.example.test/acme/widgets.git' },
          parentDirectory: parent,
          folderName: 'widgets',
        },
        backend,
      ).pipe(Effect.provideService(SettingsService, service)),
    )
    await settle()
    expect(liveBackgroundCloneTracker.listActive()[0]).toMatchObject({
      phase: 'failed',
      errorCode: 'network',
    })

    const retried = await Effect.runPromise(
      retryBackgroundClone('retry-me', backend).pipe(
        Effect.provideService(SettingsService, service),
      ),
    )
    expect(retried).toMatchObject({ ok: true })
    await vi.waitFor(() => {
      expect(liveBackgroundCloneTracker.listActive()[0]?.phase).toBe('done')
    })
    expect(clonePlainUrlMock).toHaveBeenCalledTimes(2)
  })
})
