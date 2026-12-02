import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  execFileMock,
  loadGitHandlers,
  registeredHandler,
  resetGitHandlerMocks,
} from './git-handler.test-harness'

type GitCallback = (error: Error | null, stdout: string, stderr: string) => void

const broadcastMock = vi.hoisted(() => vi.fn())
vi.mock('../../utils/broadcast', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../utils/broadcast')>()),
  broadcastToWindows: broadcastMock,
}))

const CHANGE_REQUEST = 'https://github.com/example/repo/pull/163'

/** The `git:working-tree-changed` broadcasts the renderer windows were sent. */
function treeChangeBroadcasts() {
  return broadcastMock.mock.calls.filter(([channel]) => channel === 'git:working-tree-changed')
}

/** GitHub CLI and git answer every command; `failCheckout` makes `gh pr checkout` fail. */
function answerCommands(failCheckout: boolean) {
  execFileMock.mockImplementation(
    (command: string, args: string[], _options: unknown, callback: GitCallback) => {
      const joined = args.join(' ')
      if (command === 'git' && joined === 'remote get-url origin') {
        callback(null, 'git@github.com:example/repo.git\n', '')
        return
      }
      if (failCheckout && joined.startsWith('pr checkout ')) {
        const failure = Object.assign(new Error('checkout failed'), {
          code: 1,
          stderr: 'local changes would be overwritten',
        })
        callback(failure, '', '')
        return
      }
      callback(null, '', '')
    },
  )
}

/*
 * #547: a change-request checkout moves the tree's HEAD like a branch checkout, so every window
 * re-reads it and the diff panel forgets what it remembered of that tree.
 */
describe('change request adoption broadcasts', () => {
  let registerGitHandlers: Awaited<ReturnType<typeof loadGitHandlers>>['registerGitHandlers']

  beforeEach(async () => {
    resetGitHandlerMocks()
    broadcastMock.mockReset()
    ;({ registerGitHandlers } = await loadGitHandlers())
  })

  it.each([
    { adoption: 'checkout', failCheckout: false, ok: true, broadcasts: 1 },
    { adoption: 'checkout', failCheckout: true, ok: false, broadcasts: 0 },
    // A fetch only writes a ref; no tree moved.
    { adoption: 'fetch', failCheckout: false, ok: true, broadcasts: 0 },
  ])(
    '$adoption (checkout fails: $failCheckout) broadcasts $broadcasts working-tree change',
    async ({ adoption, failCheckout, ok, broadcasts }) => {
      answerCommands(failCheckout)
      registerGitHandlers()

      const result = await registeredHandler('git:change-request:checkout')?.(
        {},
        '/tmp/repo',
        CHANGE_REQUEST,
        adoption,
      )

      expect(result).toMatchObject({ ok })
      expect(treeChangeBroadcasts()).toEqual(
        Array.from({ length: broadcasts }, () => [
          'git:working-tree-changed',
          { workingPath: '/tmp/repo' },
        ]),
      )
    },
  )
})
