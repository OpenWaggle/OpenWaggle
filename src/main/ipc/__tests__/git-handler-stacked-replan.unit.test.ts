import { beforeEach, describe, expect, it } from 'vitest'
import {
  execFileMock,
  hostCallsMock,
  loadGitHandlers,
  registeredHandler,
  resetGitHandlerMocks,
  showMessageBoxMock,
} from './git-handler.test-harness'
import {
  answerResolverReadAsUnconfigured,
  type GitCallback,
  isSourceControlResolverRead,
} from './git-handler-stacked-gates.test-harness'

/*
 * The Session Host refuses to run a stacked action whose branch or push destination changed
 * since its plan (ADR 0079). After a plan the person never saw, the window plans once more.
 */
describe('stacked action re-planning', () => {
  let registerGitHandlers: Awaited<ReturnType<typeof loadGitHandlers>>['registerGitHandlers']

  beforeEach(async () => {
    resetGitHandlerMocks()
    ;({ registerGitHandlers } = await loadGitHandlers())
  })

  it('plans only once more, then asks the person to review the action', async () => {
    let headReads = 0
    const mutations: string[] = []
    execFileMock.mockImplementation(
      (_command: string, args: string[], _options: unknown, callback: GitCallback) => {
        const joined = args.join(' ')
        if (isSourceControlResolverRead(joined)) return answerResolverReadAsUnconfigured(callback)
        if (joined === 'rev-parse --is-inside-work-tree') return callback(null, 'true\n', '')
        // Every read finds another branch, as if something kept switching it.
        if (joined === 'symbolic-ref --quiet --short HEAD') {
          headReads += 1
          return callback(null, `feature/moving-${String(headReads)}\n`, '')
        }
        if (joined === 'remote get-url origin') {
          return callback(null, 'https://github.com/example/repo.git\n', '')
        }
        if (joined === 'symbolic-ref --quiet --short refs/remotes/origin/HEAD') {
          return callback(null, 'origin/main\n', '')
        }
        if (joined.startsWith('for-each-ref --format=%(push:remotename)')) {
          return callback(null, 'origin\n', '')
        }
        if (joined === 'config --get-all push.default') return callback(null, 'current\n', '')
        if (joined.startsWith('config --get-all ') || joined.startsWith('for-each-ref')) {
          return callback(
            Object.assign(new Error('missing config'), { code: 1, stdout: '', stderr: '' }),
            '',
            '',
          )
        }
        if (joined === 'remote get-url --push --all origin') {
          return callback(null, 'https://github.com/example/repo.git\n', '')
        }
        if (joined.includes('status') || joined.includes('diff')) return callback(null, '', '')
        mutations.push(joined)
        return callback(new Error(`Unexpected mutation: ${joined}`), '', '')
      },
    )
    registerGitHandlers()

    const result = await registeredHandler('git:stacked-action:run')?.(
      { sender: {} },
      '/tmp/repo-moving-branch',
      { action: 'push' },
    )

    const plans = hostCallsMock.mock.calls.filter(
      ([channel]) => channel === 'git:stacked-action:plan',
    )
    expect(plans).toHaveLength(2)
    expect(showMessageBoxMock).not.toHaveBeenCalled()
    expect(result).toMatchObject({
      ok: false,
      code: 'unknown',
      message: expect.stringContaining('Review the action again'),
    })
    expect(mutations).toEqual([])
  })
})
