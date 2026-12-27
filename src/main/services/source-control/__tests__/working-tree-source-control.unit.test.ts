import type { ChangeRequestResult } from '@shared/types/change-request'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SourceControlProvider } from '../../../ports/source-control-provider'
import { configureChangeRequestDrivers } from '../change-request-service-runtime'
import {
  clearForkParentLookupsForTests,
  findCurrentChangeRequest,
  type UpstreamRepositoryResolver,
} from '../fork-change-requests'
import type { SourceControlSettingsAccess } from '../source-control-settings-access'
import { createSerialSourceControlSettingsAccess } from '../source-control-settings-patch'
import {
  attentionForFailure,
  resolveRemoteUrlRepository,
  type WorkingTreeSourceControl,
} from '../working-tree-source-control'
import {
  foundRequest,
  type OwnerAnswers,
  ownerChangeRequestDriver,
} from './owner-change-request-driver'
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
const FOUND_IN_ORIGIN = {
  ok: true,
  changeRequest: { ...FOUND_REQUEST, url: 'https://github.com/jdoe/app/pull/3' },
} as const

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

/** The working tree's CLI port; the lookups go through the change-request service instead. */
const ORIGIN_CLI = fromPartial<SourceControlProvider>({})

const NOT_A_FORK = { ok: true, value: { found: false } } as const
const FORK_OF_PARENT = { ok: true, value: { found: true, parent: PARENT } } as const

/** The change-request service's GitHub driver, each repository owner answering for its own. */
function useOwners(byOwner: Readonly<Record<string, OwnerAnswers>>) {
  configureChangeRequestDrivers([ownerChangeRequestDriver(byOwner)])
}

function sourceControlFor() {
  return {
    remote: { name: 'origin', url: 'git@github.com:jdoe/app.git' },
    repository: ORIGIN,
    hostState: { host: 'github.com', provider: 'github', source: 'public-host' },
    info: { id: 'github', host: 'github.com' },
    provider: ORIGIN_CLI,
    webUrl: 'https://github.com/jdoe/app',
  } satisfies WorkingTreeSourceControl
}

function findOnBranch(
  branch: string,
  access: SourceControlSettingsAccess,
  upstream: UpstreamRepositoryResolver = async () => null,
) {
  return findCurrentChangeRequest(sourceControlFor(), '/work', branch, access, upstream)
}

describe('finding the current branch change request', () => {
  beforeEach(() => clearForkParentLookupsForTests())
  afterEach(() => configureChangeRequestDrivers(null))

  it('uses the remote repository when it has the request', async () => {
    useOwners({ jdoe: { findForBranch: async () => foundRequest(FOUND_IN_ORIGIN.changeRequest) } })
    const { access } = memoryAccess()

    const found = await findOnBranch('fix', access)

    expect(found.result).toEqual(FOUND_IN_ORIGIN)
    expect(found.repository).toEqual(ORIGIN)
  })

  it('finds a fork request in the parent repository and remembers it', async () => {
    const findInParent = vi.fn(async () => foundRequest(FOUND_REQUEST))
    useOwners({
      jdoe: { forkParent: async () => FORK_OF_PARENT },
      acme: { findForForkHead: findInParent },
    })
    const { access, current } = memoryAccess()

    const found = await findOnBranch('fix', access)

    expect(found.result).toEqual(FOUND)
    expect(found.repository).toEqual(PARENT)
    expect(findInParent).toHaveBeenCalledWith(
      expect.objectContaining({ repository: PARENT, workingPath: '/work' }),
      { ref: 'fix', owner: 'jdoe', repository: 'jdoe/app' },
    )
    expect(current().sourceControlChangeRequestRepositories).toEqual({
      'github.com/jdoe/app': 'github.com/acme/app',
    })
  })

  it('remembers the parent repository as written, since GitLab paths are case-sensitive', async () => {
    const parent = { ...PARENT, owner: 'Acme-Group', repository: 'App' }
    const inParent: OwnerAnswers = {
      findForForkHead: async () =>
        foundRequest({ ...FOUND_REQUEST, url: 'https://github.com/Acme-Group/App/pull/7' }),
    }
    useOwners({
      jdoe: { forkParent: async () => ({ ok: true, value: { found: true, parent } }) },
      'Acme-Group': inParent,
    })
    const { access, current } = memoryAccess()

    await findOnBranch('fix', access)
    const remembered = vi.fn(async () => NOT_A_FORK)
    useOwners({ jdoe: { forkParent: remembered }, 'Acme-Group': inParent })
    const second = await findOnBranch('fix', access)

    expect(current().sourceControlChangeRequestRepositories).toEqual({
      'github.com/jdoe/app': 'github.com/Acme-Group/App',
    })
    expect(second.repository).toEqual(parent)
  })

  it('checks an upstream remote on the same host', async () => {
    useOwners({ acme: { findForForkHead: async () => foundRequest(FOUND_REQUEST) } })
    const { access } = memoryAccess()

    const found = await findOnBranch('fix', access, async () => PARENT)

    expect(found.repository).toEqual(PARENT)
  })

  it('asks for the fork parent only once per repository', async () => {
    const forkParent = vi.fn(async () => NOT_A_FORK)
    useOwners({ jdoe: { forkParent } })
    const { access } = memoryAccess()

    await findOnBranch('a', access)
    await findOnBranch('b', access)

    expect(forkParent).toHaveBeenCalledTimes(1)
  })

  it('asks for the fork parent again after a failed lookup', async () => {
    const forkParent = vi
      .fn<NonNullable<OwnerAnswers['forkParent']>>()
      .mockResolvedValueOnce({ ok: false, code: 'unknown', message: 'timed out' })
      .mockResolvedValue(NOT_A_FORK)
    useOwners({ jdoe: { forkParent } })
    const { access } = memoryAccess()

    await findOnBranch('a', access)
    await findOnBranch('b', access)
    await findOnBranch('c', access)

    expect(forkParent).toHaveBeenCalledTimes(2)
  })

  it('reports a fork parent that could not be asked, so "no request" is not taken as an answer', async () => {
    const timedOut = { ok: false, code: 'unknown', message: 'timed out' } as const
    useOwners({
      jdoe: { forkParent: async () => FORK_OF_PARENT },
      acme: { findForForkHead: async () => timedOut },
    })
    const { access } = memoryAccess()

    const found = await findOnBranch('fix', access)

    expect(found.result).toEqual(NO_REQUEST)
    expect(found.forkLookupFailed).toBe(true)
  })

  it('does not look elsewhere when the remote failed for another reason', async () => {
    const forkParent = vi.fn(async () => FORK_OF_PARENT)
    const failure = { ok: false, code: 'cli-missing', message: 'gh missing' } as const
    useOwners({ jdoe: { findForBranch: async () => failure, forkParent } })
    const { access } = memoryAccess()

    const found = await findOnBranch('fix', access)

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
