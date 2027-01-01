import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
  type ChangeRequestOutcome,
  NO_CHANGE_REQUEST_CAPABILITIES,
} from '@shared/types/change-request-driver'
import type {
  CreatedRepository,
  RepositoryOwner,
  RepositoryPublishExpected,
} from '@shared/types/repository-publish'
import { vi } from 'vitest'
import { runGit } from '../../adapters/git/run-git'
import { pushCurrentBranch } from '../../services/git/push-service'
import type { PublishPushBranch } from '../repository-publish'
import type { ChangeRequestDriver } from '../../ports/change-request-driver'
import type { ChangeRequestPageBackend } from '../../services/source-control/change-request-page-backend'
import { createChangeRequestService } from '../../services/source-control/change-request-service'
import { memoryAccess } from '../../services/source-control/__tests__/source-control-settings-memory'

export async function makeTempDir(tempDirs: string[], prefix: string) {
  const dir = await mkdtemp(path.join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

export async function initLocalGitRepo(
  dir: string,
  options: { readonly withCommit?: boolean } = {},
) {
  await runGit(dir, ['init', '-b', 'main'])
  await runGit(dir, ['config', 'user.email', 'mona@example.test'])
  await runGit(dir, ['config', 'user.name', 'Mona'])
  if (options.withCommit !== false) {
    await writeFile(path.join(dir, 'README.md'), '# Widgets\n', 'utf8')
    await runGit(dir, ['add', 'README.md'])
    await runGit(dir, ['commit', '-m', 'init'])
  }
}

export async function makeBareGitRemote(tempDirs: string[]) {
  const dir = await makeTempDir(tempDirs, 'ow-publish-bare-')
  await runGit(dir, ['init', '--bare'])
  return dir
}

function settingsAccess() {
  return memoryAccess({ sourceControlHostProviders: { 'gitlab.example.test': 'gitlab' } }).access
}

export function makeFakePublishDriver(input: {
  readonly id: 'github' | 'gitlab' | 'tanstack-source'
  readonly createRepository?: boolean
  readonly owners?: () => Promise<ChangeRequestOutcome<readonly RepositoryOwner[]>>
  readonly create?: () => Promise<ChangeRequestOutcome<CreatedRepository>>
}) {
  const capabilities = {
    ...NO_CHANGE_REQUEST_CAPABILITIES,
    createRepository: input.createRepository ?? true,
  }
  const notImplemented = async () => ({
    ok: false as const,
    code: 'unsupported' as const,
    message: 'unused',
  })
  const driver: ChangeRequestDriver = {
    id: input.id,
    capabilities,
    viewer: notImplemented,
    list: notImplemented,
    summary: notImplemented,
    detail: notImplemented,
    ...(capabilities.createRepository
      ? {
          listRepositoryOwners:
            input.owners ??
            (async () => ({
              ok: true as const,
              value: [{ login: 'mona', label: 'mona', kind: 'personal' as const }],
            })),
          createRepository:
            input.create ??
            (async () => ({
              ok: false as const,
              code: 'unknown' as const,
              message: 'not configured',
            })),
        }
      : {}),
  }
  return driver
}

export function makeFakePublishBackend(
  drivers: readonly ChangeRequestDriver[],
  hosts: readonly {
    readonly provider: 'github' | 'gitlab' | 'tanstack-source'
    readonly host: string
  }[],
) {
  const service = createChangeRequestService({ drivers, ttlMs: 0 })
  const backend: ChangeRequestPageBackend = {
    service: () => ({
      list: service.list,
      summary: service.summary,
      detail: service.detail,
      checks: service.checks,
      activity: service.activity,
      checkLogs: service.checkLogs,
      viewer: service.viewer,
      findForBranch: service.findForBranch,
      findForForkHead: service.findForForkHead,
      forkParent: service.forkParent,
      create: service.create,
      runAction: service.runAction,
      invalidateAll: service.invalidateAll,
      holdLiveEvents: service.holdLiveEvents,
      readsWithoutCheckout: service.readsWithoutCheckout,
      ready: async () => ({ ok: true as const, value: null }),
      use: (run) => run(service),
      onRead: service.onRead,
      onAnyChange: service.onAnyChange,
    }),
    access: settingsAccess,
    hosts: async () => hosts,
    projects: async () => [],
    projectOf: async () => null,
    forgetProject: vi.fn(),
  }
  return backend
}

/**
 * Sends a host's clone URL to a local bare repository, as the person's own `url.<base>.insteadOf`
 * config would, so a publish pushes to a real remote without the network.
 */
export async function routeCloneUrlToBare(repo: string, cloneUrl: string, bare: string) {
  await runGit(repo, ['config', `url.${bare}.insteadOf`, cloneUrl])
}

/** The Host's push as the app wires it: the real `pushCurrentBranch`, given the pinned target. */
export const realPushBranch: PublishPushBranch = (projectPath, target) =>
  pushCurrentBranch(projectPath, target.remote, target)

/** A driver whose create answers with `repository` under `cloneUrl` on `host`. */
export function creatingDriver(input: {
  readonly id: 'github' | 'gitlab' | 'tanstack-source'
  readonly host: string
  readonly cloneUrl: string | null
  readonly webUrl?: string | null
  readonly owners?: readonly RepositoryOwner[]
}) {
  return makeFakePublishDriver({
    id: input.id,
    ...(input.owners === undefined
      ? {}
      : { owners: async () => ({ ok: true as const, value: input.owners ?? [] }) }),
    create: async () => ({
      ok: true,
      value: {
        repository: { provider: input.id, host: input.host, owner: 'mona', repository: 'widgets' },
        cloneUrl: input.cloneUrl,
        webUrl: input.webUrl === undefined ? `https://${input.host}/mona/widgets` : input.webUrl,
        visibility: 'private',
      },
    }),
  })
}

/** What `prepare` answers for a personal `mona` account publishing `main` to a repository with no remote. */
export const EXPECTED_ORIGIN: RepositoryPublishExpected = {
  remoteName: 'origin',
  branch: 'main',
  owner: 'mona',
  upstream: null,
}
