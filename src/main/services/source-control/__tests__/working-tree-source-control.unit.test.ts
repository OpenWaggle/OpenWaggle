import type { ChangeRequestResult } from '@shared/types/change-request'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createLegacyCliChangeRequestDriver } from '../../../adapters/source-control/legacy-cli-change-request-driver'
import type { SourceControlProvider } from '../../../ports/source-control-provider'
import { configureChangeRequestDrivers } from '../change-request-service-runtime'
import { clearForkParentLookupsForTests, findCurrentChangeRequest } from '../fork-change-requests'
import type { SourceControlSettingsAccess } from '../source-control-settings-access'
import { createSerialSourceControlSettingsAccess } from '../source-control-settings-patch'
import {
  attentionForFailure,
  resolveRemoteUrlRepository,
  type WorkingTreeSourceControl,
} from '../working-tree-source-control'
import { offlineResolutionDeps } from './source-control-test-deps'

const ORIGIN = { provider: 'github', host: 'github.com', owner: 'jdoe', repository: 'app' } as const
const PARENT = { provider: 'github', host: 'github.com', owner: 'acme', repository: 'app' } as const
const NO_REQUEST: ChangeRequestResult = {
  ok: false,
  code: 'no-change-request',
  message: 'No pull request found for ref.',
}
const FOUND_REQUEST = {
  title: 'Fix',
  url: 'https://github.com/acme/app/pull/7',
  baseRef: 'main',
  headRef: 'fix',
  state: 'open',
} as const
const FOUND: ChangeRequestResult = { ok: true, changeRequest: FOUND_REQUEST }
const FOUND_IN_ORIGIN: ChangeRequestResult = {
  ok: true,
  changeRequest: { ...FOUND_REQUEST, url: 'https://github.com/jdoe/app/pull/3' },
}

type Stored = Awaited<ReturnType<SourceControlSettingsAccess['read']>>

function memoryAccess(initial: Partial<Stored> = {}) {
  let stored: Stored = {
    changeRequestOpenDestination: DEFAULT_SETTINGS.changeRequestOpenDestination,
    changeRequestOpenDestinationByProject: {},
    sourceControlHostProviders: {},
    sourceControlDetectedHostProviders: {},
    sourceControlRepositoryAccounts: {},
    sourceControlChangeRequestRepositories: {},
    sourceControlProjectDeclarations: {},
    ...initial,
  }
  return {
    access: createSerialSourceControlSettingsAccess({
      read: async () => stored,
      update: async (partial) => {
        stored = { ...stored, ...partial }
      },
    }),
    current: () => stored,
  }
}

function provider(overrides: Partial<SourceControlProvider>) {
  return fromPartial<SourceControlProvider>({
    resolveChangeRequestForRef: async () => NO_REQUEST,
    forkParent: async () => ({ ok: true, parent: null }),
    findChangeRequestForForkHead: async () => NO_REQUEST,
    account: () => null,
    ...overrides,
  })
}

/**
 * The change-request service's GitHub driver, as the CLI adapter of each repository owner: the
 * lookups go through the service, and each fake answers for its own repository.
 */
function useProviders(byOwner: Readonly<Record<string, SourceControlProvider>>) {
  configureChangeRequestDrivers([
    createLegacyCliChangeRequestDriver('github', async (repository) => {
      return byOwner[repository.owner] ?? null
    }),
  ])
}

function sourceControlFor(origin: SourceControlProvider) {
  return {
    remote: { name: 'origin', url: 'git@github.com:jdoe/app.git' },
    repository: ORIGIN,
    hostState: { host: 'github.com', provider: 'github', source: 'public-host' },
    info: { id: 'github', host: 'github.com' },
    provider: origin,
    webUrl: 'https://github.com/jdoe/app',
  } satisfies WorkingTreeSourceControl
}

describe('finding the current branch change request', () => {
  beforeEach(() => clearForkParentLookupsForTests())
  afterEach(() => configureChangeRequestDrivers(null))

  it('uses the remote repository when it has the request', async () => {
    const origin = provider({ resolveChangeRequestForRef: async () => FOUND_IN_ORIGIN })
    useProviders({ jdoe: origin })
    const { access } = memoryAccess()

    const found = await findCurrentChangeRequest(
      sourceControlFor(origin),
      '/work',
      'fix',
      access,
      async () => null,
    )

    expect(found.result).toEqual(FOUND_IN_ORIGIN)
    expect(found.repository).toEqual(ORIGIN)
  })

  it('finds a fork request in the parent repository and remembers it', async () => {
    const findInParent = vi.fn(async () => FOUND)
    const origin = provider({ forkParent: async () => ({ ok: true, parent: PARENT }) })
    useProviders({ jdoe: origin, acme: provider({ findChangeRequestForForkHead: findInParent }) })
    const { access, current } = memoryAccess()

    const found = await findCurrentChangeRequest(
      sourceControlFor(origin),
      '/work',
      'fix',
      access,
      async () => null,
    )

    expect(found.result).toEqual(FOUND)
    expect(found.repository).toEqual(PARENT)
    expect(findInParent).toHaveBeenCalledWith('/work', {
      ref: 'fix',
      owner: 'jdoe',
      repository: 'jdoe/app',
    })
    expect(current().sourceControlChangeRequestRepositories).toEqual({
      'github.com/jdoe/app': 'github.com/acme/app',
    })
  })

  it('remembers the parent repository as written, since GitLab paths are case-sensitive', async () => {
    const parent = { ...PARENT, owner: 'Acme-Group', repository: 'App' }
    const origin = provider({ forkParent: async () => ({ ok: true, parent }) })
    const foundInParent: ChangeRequestResult = {
      ok: true,
      changeRequest: { ...FOUND_REQUEST, url: 'https://github.com/Acme-Group/App/pull/7' },
    }
    const inParent = provider({ findChangeRequestForForkHead: async () => foundInParent })
    useProviders({ jdoe: origin, 'Acme-Group': inParent })
    const { access, current } = memoryAccess()

    await findCurrentChangeRequest(
      sourceControlFor(origin),
      '/work',
      'fix',
      access,
      async () => null,
    )
    const remembered = vi.fn(async () => ({ ok: true, parent: null }) as const)
    useProviders({ jdoe: provider({ forkParent: remembered }), 'Acme-Group': inParent })
    const second = await findCurrentChangeRequest(
      sourceControlFor(origin),
      '/work',
      'fix',
      access,
      async () => null,
    )

    expect(current().sourceControlChangeRequestRepositories).toEqual({
      'github.com/jdoe/app': 'github.com/Acme-Group/App',
    })
    expect(second.repository).toEqual(parent)
  })

  it('checks an upstream remote on the same host', async () => {
    const origin = provider({})
    useProviders({
      jdoe: origin,
      acme: provider({ findChangeRequestForForkHead: async () => FOUND }),
    })
    const { access } = memoryAccess()

    const found = await findCurrentChangeRequest(
      sourceControlFor(origin),
      '/work',
      'fix',
      access,
      async () => PARENT,
    )

    expect(found.repository).toEqual(PARENT)
  })

  it('asks for the fork parent only once per repository', async () => {
    const forkParent = vi.fn(async () => ({ ok: true, parent: null }) as const)
    const origin = provider({ forkParent })
    useProviders({ jdoe: origin })
    const { access } = memoryAccess()

    await findCurrentChangeRequest(sourceControlFor(origin), '/work', 'a', access, async () => null)
    await findCurrentChangeRequest(sourceControlFor(origin), '/work', 'b', access, async () => null)

    expect(forkParent).toHaveBeenCalledTimes(1)
  })

  it('asks for the fork parent again after a failed lookup', async () => {
    const forkParent = vi
      .fn<SourceControlProvider['forkParent']>()
      .mockResolvedValueOnce({ ok: false })
      .mockResolvedValue({ ok: true, parent: null })
    const origin = provider({ forkParent })
    useProviders({ jdoe: origin })
    const { access } = memoryAccess()

    await findCurrentChangeRequest(sourceControlFor(origin), '/work', 'a', access, async () => null)
    await findCurrentChangeRequest(sourceControlFor(origin), '/work', 'b', access, async () => null)
    await findCurrentChangeRequest(sourceControlFor(origin), '/work', 'c', access, async () => null)

    expect(forkParent).toHaveBeenCalledTimes(2)
  })

  it('reports a fork parent that could not be asked, so "no request" is not taken as an answer', async () => {
    const origin = provider({ forkParent: async () => ({ ok: true, parent: PARENT }) })
    const timedOut: ChangeRequestResult = { ok: false, code: 'unknown', message: 'timed out' }
    useProviders({
      jdoe: origin,
      acme: provider({ findChangeRequestForForkHead: async () => timedOut }),
    })
    const { access } = memoryAccess()

    const found = await findCurrentChangeRequest(
      sourceControlFor(origin),
      '/work',
      'fix',
      access,
      async () => null,
    )

    expect(found.result).toEqual(NO_REQUEST)
    expect(found.forkLookupFailed).toBe(true)
  })

  it('does not look elsewhere when the remote failed for another reason', async () => {
    const forkParent = vi.fn(async () => ({ ok: true, parent: PARENT }) as const)
    const failure: ChangeRequestResult = { ok: false, code: 'cli-missing', message: 'gh missing' }
    const origin = provider({ resolveChangeRequestForRef: async () => failure, forkParent })
    useProviders({ jdoe: origin })
    const { access } = memoryAccess()

    const found = await findCurrentChangeRequest(
      sourceControlFor(origin),
      '/work',
      'fix',
      access,
      async () => null,
    )

    expect(found.result).toEqual(failure)
    expect(forkParent).not.toHaveBeenCalled()
  })
})

describe('resolving another remote URL', () => {
  // The agent's pull request tools refuse a URL whose provider was only guessed, so they need
  // to know how it was decided.
  it.each([
    ['https://github.com/acme/app.git', 'public-host'],
    ['https://gitlab.acme.io/acme/app.git', 'host-name'],
    ['https://code.acme.io/group/sub/app.git', 'repository-path'],
  ] as const)('says how the provider of %s was decided', async (url, source) => {
    const resolved = await resolveRemoteUrlRepository('/repo', url, offlineResolutionDeps(), null)

    expect(resolved?.source).toBe(source)
  })
})

describe('the fix for a CLI failure', () => {
  it('names the CLI to install or the host to sign in to', () => {
    const info = { id: 'gitlab', host: 'git.acme.io' } as const
    expect(attentionForFailure({ ok: false, code: 'cli-missing', message: '' }, info)).toEqual({
      kind: 'cli-missing',
      provider: 'gitlab',
      host: 'git.acme.io',
      cli: 'glab',
    })
    expect(
      attentionForFailure({ ok: false, code: 'not-authenticated', message: '' }, info),
    ).toMatchObject({ kind: 'not-signed-in', provider: 'gitlab', host: 'git.acme.io', cli: 'glab' })
    expect(attentionForFailure({ ok: false, code: 'unknown', message: '' }, info)).toBeNull()
  })
})
