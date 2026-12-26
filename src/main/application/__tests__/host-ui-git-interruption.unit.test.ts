import { beforeEach, describe, expect, it, vi } from 'vitest'
import { abortWhen } from './host-ui-git-interruption.test-support'

const { pending, invalidateVcsStatusMock, invalidateGitStatusCacheMock } = vi.hoisted(() => ({
  /** The provider call in flight; the test answers it after the connection closed. */
  pending: { started: Promise.withResolvers<void>(), answer: Promise.withResolvers<unknown>() },
  invalidateVcsStatusMock: vi.fn(),
  invalidateGitStatusCacheMock: vi.fn(),
}))

function providerCall() {
  pending.started.resolve()
  return pending.answer.promise
}

vi.mock('../../services/source-control/source-control-configuration', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../services/source-control/source-control-configuration')
  >()),
  configureSourceControl: providerCall,
}))
vi.mock('../../services/source-control/source-control-runtime', () => ({
  sourceControlSettingsAccess: () => ({}),
}))
vi.mock('../../services/source-control/change-request-provider', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../services/source-control/change-request-provider')
  >()),
  resolveSourceControlRepository: async () => ({
    provider: { checkoutChangeRequest: providerCall },
    repository: { provider: 'github', host: 'github.com', owner: 'acme', repository: 'app' },
    info: { id: 'github', host: 'github.com' },
    remoteName: 'origin',
  }),
}))
vi.mock('../../services/git/vcs-status-cache', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/git/vcs-status-cache')>()),
  invalidateVcsStatus: invalidateVcsStatusMock,
}))
vi.mock('../../services/git-status-cache', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/git-status-cache')>()),
  invalidateGitStatusCache: invalidateGitStatusCacheMock,
}))

/** Closes the connection once the provider call started, then answers it. */
async function closeMidCall(channel: string, args: readonly unknown[]) {
  const sent = abortWhen(channel, args, () => pending.started.promise)
  await pending.started.promise
  await Promise.resolve()
  pending.answer.resolve({ ok: true })
  return sent
}

/*
 * The Host races each Host UI request against its connection, which aborts when the desktop app
 * quits or dies (ADR 0079). These operations call a provider, then drop the statuses it changed;
 * the second step must run even when the app went away during the first.
 */
describe('source-control mutations when the desktop app goes away mid-request', () => {
  beforeEach(() => {
    pending.started = Promise.withResolvers<void>()
    pending.answer = Promise.withResolvers<unknown>()
    invalidateVcsStatusMock.mockClear()
    invalidateGitStatusCacheMock.mockClear()
  })

  it('drops every VCS status after a provider choice it saved', async () => {
    const outcome = await closeMidCall('source-control:configure', [
      { kind: 'set-host-provider', host: 'git.example.com', provider: 'gitlab' },
    ])

    expect(outcome.settled).toBe('aborted')
    expect(invalidateVcsStatusMock).toHaveBeenCalledWith()
  })

  it('drops the statuses of the tree a change request checkout moved', async () => {
    const outcome = await closeMidCall('git:change-request:checkout', [
      '/tmp/repo',
      '42',
      'checkout',
    ])

    expect(outcome.settled).toBe('aborted')
    expect(invalidateGitStatusCacheMock).toHaveBeenCalledWith('/tmp/repo')
    expect(invalidateVcsStatusMock).toHaveBeenCalledWith('/tmp/repo')
  })
})
