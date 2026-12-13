import * as Effect from 'effect/Effect'
import { beforeEach, describe, expect, it } from 'vitest'
import { execFileMock, loadGitHandlers, resetGitHandlerMocks } from './git-handler.test-harness'
import {
  answerResolverReadAsUnconfigured,
  type GitCallback,
  isSourceControlResolverRead,
} from './git-handler-stacked-gates.test-harness'

const TOKEN_URL = 'https://person:ghp_secret-token@github.com/example/repo.git'

/** A feature branch whose remote URL carries a token, as a credential-in-URL remote does. */
function answerWithTokenRemote() {
  execFileMock.mockImplementation(
    (_command: string, args: string[], _options: unknown, callback: GitCallback) => {
      const joined = args.join(' ')
      if (isSourceControlResolverRead(joined)) return answerResolverReadAsUnconfigured(callback)
      if (joined === 'rev-parse --is-inside-work-tree') return callback(null, 'true\n', '')
      if (joined === 'symbolic-ref --quiet --short HEAD') return callback(null, 'feature/x\n', '')
      if (joined === 'remote get-url origin') return callback(null, `${TOKEN_URL}\n`, '')
      if (joined === 'remote get-url --push --all origin') {
        return callback(null, `${TOKEN_URL}\n`, '')
      }
      if (joined === 'symbolic-ref --quiet --short refs/remotes/origin/HEAD') {
        return callback(null, 'origin/main\n', '')
      }
      if (joined.startsWith('for-each-ref --format=%(push:remotename)')) {
        return callback(null, 'origin\n', '')
      }
      if (joined === 'config --get-all push.default') return callback(null, 'current\n', '')
      if (joined.startsWith('config --get-all ') || joined.startsWith('for-each-ref')) {
        // Git's answer for a key that is not set: exit 1 and no output.
        const missing = Object.assign(new Error('missing'), { code: 1, stdout: '', stderr: '' })
        return callback(missing, '', '')
      }
      return callback(null, '', '')
    },
  )
}

// The plan leaves the Session Host for the desktop app (ADR 0079), so it carries no remote URL.
describe('the target identity of a stacked action plan', () => {
  beforeEach(async () => {
    resetGitHandlerMocks()
    await loadGitHandlers()
  })

  it('is a digest that does not carry a token from the remote URL', async () => {
    answerWithTokenRemote()
    const { planDefaultBranchAction } =
      await import('../../services/git/stacked-action-default-branch-gate')

    const plan = await Effect.runPromise(
      planDefaultBranchAction('/tmp/repo-token-remote', { action: 'push' }),
    )

    expect(plan).toMatchObject({
      ok: true,
      targetIdentity: expect.stringMatching(/^[0-9a-f]{64}$/),
    })
    expect(JSON.stringify(plan)).not.toContain('ghp_secret-token')
  })
})
