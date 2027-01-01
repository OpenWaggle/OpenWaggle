import { safeDecodeUnknown } from '@shared/schema'
import { repositoryCloneOperationSchema } from '@shared/schemas/repository-clone'
import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import { DEFAULT_SETTINGS, type Settings } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fromPartial } from '@total-typescript/shoehorn'
import type { ChangeRequestService } from '../../services/source-control/change-request-service'
import type { ChangeRequestPageBackend } from '../../services/source-control/change-request-page-backend'
import type { SourceControlSettingsAccess } from '../../services/source-control/source-control-settings-access'
import { SettingsService, type SettingsServiceShape } from '../../services/settings-service'
import {
  resetLiveBackgroundCloneTrackerForTests,
  runBackgroundRepositoryCloneOperation,
} from '../repository-clone-background-operations'

const GITHUB_REPO: SourceControlRepositoryIdentity = {
  provider: 'github',
  host: 'github.com',
  owner: 'acme',
  repository: 'widgets',
}

function makeSettingsService() {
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

function makeBackend(overrides: Partial<ChangeRequestPageBackend> = {}) {
  const access: SourceControlSettingsAccess = {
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
  }
  const backend: ChangeRequestPageBackend = {
    service: () =>
      fromPartial({
        use: async <T>(run: (service: ChangeRequestService) => Promise<T>) =>
          run(
            fromPartial({
              capabilities: (provider: string) =>
                provider === 'gitlab'
                  ? { hostRepositoryList: false }
                  : { hostRepositoryList: true },
              listRepositories: async () => ({
                ok: true as const,
                value: [
                  {
                    owner: 'acme',
                    repository: 'widgets',
                    fullName: 'acme/widgets',
                    description: 'Core widgets',
                    isPrivate: false,
                    defaultBranch: 'main',
                    updatedAt: '2026-12-30T09:00:00Z',
                    cloneUrl: 'https://github.com/acme/widgets.git',
                  },
                  {
                    owner: 'acme',
                    repository: 'other',
                    fullName: 'acme/other',
                    description: null,
                    isPrivate: true,
                    defaultBranch: 'main',
                    updatedAt: '2026-12-29T09:00:00Z',
                    cloneUrl: 'https://github.com/acme/other.git',
                  },
                ],
              }),
            }),
          ),
      }),
    access: () => access,
    hosts: async () => [{ provider: 'github', host: 'github.com' }],
    projects: async () => [
      {
        projectPath: '/work/projects/widgets-existing',
        repository: GITHUB_REPO,
        remoteName: 'upstream',
      },
    ],
    projectOf: async (repo) =>
      repo.owner === 'acme' && repo.repository === 'widgets'
        ? '/work/projects/widgets-existing'
        : null,
    forgetProject: vi.fn(),
    ...overrides,
  }
  return backend
}

describe('repository-clone-background-operations', () => {
  afterEach(() => {
    resetLiveBackgroundCloneTrackerForTests()
  })

  it('decodes all revision-45 operation shapes through repositoryCloneOperationSchema', () => {
    const validOps = [
      { action: 'list-hosts' },
      {
        action: 'list-repositories',
        provider: 'github',
        host: 'github.com',
        query: 'wid',
        limit: 20,
      },
      { action: 'inspect-url', url: 'https://github.com/acme/widgets.git' },
      {
        action: 'start-clone',
        target: { kind: 'url', url: 'git@github.com:acme/widgets.git' },
        parentDirectory: '/work/projects',
        folderName: 'widgets',
      },
      { action: 'list-active' },
      { action: 'retry', cloneId: 'clone-1' },
      { action: 'dismiss', cloneId: 'clone-1' },
    ]
    for (const op of validOps) {
      expect(safeDecodeUnknown(repositoryCloneOperationSchema, op).success).toBe(true)
    }
  })

  it('lists only the connected hosts whose driver can list repositories', async () => {
    const { service } = makeSettingsService()
    const result = await Effect.runPromise(
      runBackgroundRepositoryCloneOperation(
        { action: 'list-hosts' },
        makeBackend({
          hosts: async () => [
            { provider: 'github', host: 'github.com' },
            { provider: 'gitlab', host: 'gitlab.example.test' },
          ],
        }),
      ).pipe(Effect.provideService(SettingsService, service)),
    )

    expect(result).toEqual({ hosts: [{ provider: 'github', host: 'github.com' }] })
  })

  it('lists repositories with multi-remote existing-project detection (#811)', async () => {
    const { service } = makeSettingsService()
    const result = await Effect.runPromise(
      runBackgroundRepositoryCloneOperation(
        { action: 'list-repositories', provider: 'github', host: 'github.com' },
        makeBackend(),
      ).pipe(Effect.provideService(SettingsService, service)),
    )

    expect(result).toEqual({
      ok: true,
      repositories: [
        expect.objectContaining({
          fullName: 'acme/widgets',
          existingProjectPath: '/work/projects/widgets-existing',
        }),
        expect.objectContaining({
          fullName: 'acme/other',
          existingProjectPath: null,
        }),
      ],
    })
  })

  it('inspects URLs, detects existing projects on connected hosts, and keeps unknown hosts plain-git', async () => {
    const { service } = makeSettingsService()
    const backend = makeBackend()

    const knownHttps = await Effect.runPromise(
      runBackgroundRepositoryCloneOperation(
        { action: 'inspect-url', url: 'https://github.com/acme/widgets.git' },
        backend,
      ).pipe(Effect.provideService(SettingsService, service)),
    )
    expect(knownHttps).toMatchObject({
      ok: true,
      transport: 'https',
      host: 'github.com',
      repository: GITHUB_REPO,
      existingProjectPath: '/work/projects/widgets-existing',
    })

    const unknownHost = await Effect.runPromise(
      runBackgroundRepositoryCloneOperation(
        { action: 'inspect-url', url: 'https://git.unknown.example.test/acme/widgets.git' },
        backend,
      ).pipe(Effect.provideService(SettingsService, service)),
    )
    expect(unknownHost).toMatchObject({
      ok: true,
      transport: 'https',
      host: 'git.unknown.example.test',
      repository: null,
      existingProjectPath: null,
    })

    const refused = await Effect.runPromise(
      runBackgroundRepositoryCloneOperation(
        { action: 'inspect-url', url: 'file:///tmp/evil' },
        backend,
      ).pipe(Effect.provideService(SettingsService, service)),
    )
    expect(refused).toMatchObject({ ok: false })
  })
})
