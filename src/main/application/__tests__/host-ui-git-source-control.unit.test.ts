import * as Effect from 'effect/Effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { unusedGitSessionStore } from './git-host-test-services'

const mocks = vi.hoisted(() => ({
  invalidateVcsStatus: vi.fn(),
  forgetRemoteRefProbes: vi.fn(),
  configureSourceControl: vi.fn(),
}))

vi.mock('../../services/git/vcs-status-cache', () => ({
  invalidateVcsStatus: mocks.invalidateVcsStatus,
  readLocalVcsStatus: vi.fn(),
  readRemoteVcsStatus: vi.fn(),
}))
// change-request-operations.ts loads the pull request tools' module, whose peers read the rest.
vi.mock('../../services/source-control/live-resolution-deps', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/source-control/live-resolution-deps')>()),
  forgetRemoteRefProbes: mocks.forgetRemoteRefProbes,
}))
vi.mock('../../services/source-control/source-control-configuration', () => ({
  configureSourceControl: mocks.configureSourceControl,
  resolveChangeRequestOpenDestination: vi.fn(),
}))

vi.mock('../../services/source-control/source-control-hosts-list', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../services/source-control/source-control-hosts-list')
  >()),
  listSourceControlHosts: vi.fn(),
}))

const { dispatchHostUiGitOperation } = await import('../host-ui-git-dispatcher')

function invoke(
  channel: 'source-control:refresh-status' | 'source-control:configure',
  ...args: unknown[]
) {
  const operation = dispatchHostUiGitOperation(channel, args, { negotiatedRevision: undefined })
  return Effect.runPromise(Effect.provide(operation, unusedGitSessionStore()))
}

describe('source control in the Session Host', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('forgets cached status for a re-check after signing in', async () => {
    await invoke('source-control:refresh-status', '/work/app')

    expect(mocks.invalidateVcsStatus).toHaveBeenCalledWith('/work/app')
    expect(mocks.forgetRemoteRefProbes).toHaveBeenCalled()
  })

  it('rejects a working path that is not a path', async () => {
    await expect(invoke('source-control:refresh-status', 42)).rejects.toThrow()
    expect(mocks.invalidateVcsStatus).not.toHaveBeenCalled()
  })

  it('refreshes every status after a successful change', async () => {
    mocks.configureSourceControl.mockResolvedValue({ ok: true })

    await invoke('source-control:configure', {
      kind: 'set-host-provider',
      host: 'git.acme.io',
      provider: 'gitlab',
    })

    expect(mocks.invalidateVcsStatus).toHaveBeenCalled()
  })
})
