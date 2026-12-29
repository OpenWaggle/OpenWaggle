import * as Effect from 'effect/Effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type * as RunGitModule from '../../../adapters/git/run-git'

/*
 * Regression guards for PR #811 Round 1 review:
 * - End-to-end `checkoutChangeRequest(..., 'fetch')` on a multi-remote repo matches a non-origin
 *   remote via `resolveRepositoryForReference` / `adoptChangeRequestHead` and fetches through it.
 * - All downstream Git commands pass `'--'` before `remoteName` (`git-token-fetch`,
 *   `change-request-work-on-head`, `change-request-ref-fetch`) to block flag injection.
 * - `listGitRemotes` caps subprocess concurrency at 4 while keeping `origin`-first order.
 */

const gitCalls = vi.hoisted(() => ({
  runGit: vi.fn<(typeof RunGitModule)['runGit']>(),
}))

vi.mock('../../../adapters/git/run-git', async (importOriginal) => {
  const real = await importOriginal<typeof RunGitModule>()
  return { ...real, runGit: gitCalls.runGit }
})

const { checkoutChangeRequest } = await import('../change-request-operations')
const { fetchChangeRequestRef } = await import('../change-request-ref-fetch')
const { fetchChangeRequestHead } = await import('../change-request-work-on-head')
const { tokenFetchGit } = await import('../git-token-fetch')
const { listGitRemotes, resolvePrimaryRemoteResult } = await import('../primary-remote')

const OK = (stdout = '') => ({ code: 0, stdout, stderr: '' })

beforeEach(() => {
  gitCalls.runGit.mockReset()
})

describe('multi-remote adoption and `--` argument separation', () => {
  it('routes checkoutChangeRequest(fetch) through a matched non-origin remote end-to-end', async () => {
    const recorded: string[][] = []
    gitCalls.runGit.mockImplementation(async (_cwd, args) => {
      recorded.push([...args])
      const key = args.join(' ')
      if (key === 'rev-parse --path-format=absolute --git-common-dir') return OK('/tmp/repo/.git\n')
      if (key === 'remote get-url origin') {
        return OK('https://source.tanstack.com/@acme/widgets.git\n')
      }
      if (key === 'remote') return OK('origin\ngithub\n')
      if (key === 'remote get-url -- origin') {
        return OK('https://source.tanstack.com/@acme/widgets.git\n')
      }
      if (key === 'remote get-url -- github') return OK('git@github.com:acme/widgets.git\n')
      if (key === 'fetch -- github +refs/pull/42/head:refs/openwaggle/change-requests/42') {
        return OK('')
      }
      return { code: 1, stdout: '', stderr: `unexpected git args: ${key}` }
    })

    const result = await Effect.runPromise(
      checkoutChangeRequest('/tmp/repo', 'https://github.com/acme/widgets/pull/42', 'fetch'),
    )

    expect(result).toEqual({ ok: true, reference: 'refs/openwaggle/change-requests/42' })
    expect(recorded).toContainEqual([
      'fetch',
      '--',
      'github',
      '+refs/pull/42/head:refs/openwaggle/change-requests/42',
    ])
    expect(recorded.some((args) => args.includes('fetch') && args.includes('origin'))).toBe(false)
  })

  it('passes `--` before remoteName in tokenFetchGit, fetchChangeRequestHead, and fetchChangeRequestRef', async () => {
    const recorded: string[][] = []
    gitCalls.runGit.mockImplementation(async (_cwd, args) => {
      recorded.push([...args])
      const key = args.join(' ')
      if (key === 'remote get-url -- github') return OK('https://source.tanstack.com/@acme/app\n')
      if (key === 'config --show-scope -z --list --includes') return OK('')
      if (key === 'check-ref-format --branch feature') return OK('')
      if (args.includes('ls-remote')) {
        return OK('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\trefs/pull/7/head\n')
      }
      if (args.includes('fetch')) return OK('')
      if (key === 'rev-parse --verify --quiet refs/openwaggle/change-requests/7^{commit}') {
        return OK('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\n')
      }
      return OK('')
    })

    const tokenGit = await tokenFetchGit('/tmp/repo', 'github', {
      host: 'source.tanstack.com',
      token: 'secret-token',
    })
    expect('args' in tokenGit).toBe(true)
    expect(recorded).toContainEqual(['remote', 'get-url', '--', 'github'])

    recorded.length = 0
    const head = await fetchChangeRequestHead({
      projectPath: '/tmp/repo',
      remoteName: 'github',
      url: 'https://github.com/acme/app/pull/7',
      headRef: 'feature',
      noun: 'pull request',
      crossRepository: false,
    })
    expect(head.ok).toBe(true)
    expect(recorded).toContainEqual([
      'ls-remote',
      '--',
      'github',
      'refs/heads/feature',
      'refs/pull/7/head',
    ])
    expect(recorded).toContainEqual([
      'fetch',
      '--',
      'github',
      '+refs/pull/7/head:refs/openwaggle/change-requests/7',
    ])

    recorded.length = 0
    const fetched = await fetchChangeRequestRef(
      '/tmp/repo',
      'github',
      'https://github.com/acme/app/pull/7',
      { credential: null, advice: null },
    )
    expect(fetched).toEqual({ ok: true, reference: 'refs/openwaggle/change-requests/7' })
    expect(recorded).toContainEqual([
      'fetch',
      '--',
      'github',
      '+refs/pull/7/head:refs/openwaggle/change-requests/7',
    ])
  })

  it('caps listGitRemotes subprocess concurrency and preserves origin-first order', async () => {
    let inFlight = 0
    let maxInFlight = 0
    const remotes = ['alpha', 'beta', 'gamma', 'delta', 'origin', 'epsilon', 'zeta']
    gitCalls.runGit.mockImplementation(async (_cwd, args) => {
      if (args.join(' ') === 'remote') return OK(`${remotes.join('\n')}\n`)
      inFlight += 1
      maxInFlight = Math.max(maxInFlight, inFlight)
      await new Promise((resolve) => setTimeout(resolve, 10))
      inFlight -= 1
      const name = args.at(-1) ?? ''
      return OK(`https://github.com/acme/${name}.git\n`)
    })

    const listed = await listGitRemotes('/tmp/repo')

    expect(maxInFlight).toBeLessThanOrEqual(4)
    expect(listed.map((entry) => entry.name)).toEqual([
      'origin',
      'alpha',
      'beta',
      'gamma',
      'delta',
      'epsilon',
      'zeta',
    ])
  })

  it('skips leading-dash remotes and passes `--` in resolvePrimaryRemoteResult', async () => {
    const recorded: string[][] = []
    gitCalls.runGit.mockImplementation(async (_cwd, args) => {
      recorded.push([...args])
      const key = args.join(' ')
      if (key === 'remote get-url origin') {
        return { code: 2, stdout: '', stderr: "error: No such remote 'origin'" }
      }
      if (key === 'remote') return OK('--upload-pack=evil\nupstream\n')
      if (key === 'remote get-url -- upstream') return OK('git@github.com:acme/widgets.git\n')
      return { code: 1, stdout: '', stderr: `unexpected: ${key}` }
    })

    const resolved = await resolvePrimaryRemoteResult('/tmp/repo')

    expect(resolved).toEqual({
      ok: true,
      remote: { name: 'upstream', url: 'git@github.com:acme/widgets.git' },
    })
    expect(recorded).toContainEqual(['remote', 'get-url', '--', 'upstream'])
  })
})
