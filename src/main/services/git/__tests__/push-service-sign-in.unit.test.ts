import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PrimaryRemoteResolution } from '../../../services/git/primary-remote'

/* How a push signs in: the token the sign-in hands over, its advice, and its refusal. */

const { isGitRepositoryMock, resolvePrimaryRemoteResultMock, runGitMock } = vi.hoisted(() => ({
  isGitRepositoryMock: vi.fn(async () => true),
  resolvePrimaryRemoteResultMock: vi.fn<() => Promise<PrimaryRemoteResolution>>(async () => ({
    ok: true,
    remote: { name: 'origin', url: 'https://example.com/o/r' },
  })),
  runGitMock: vi.fn(),
}))

vi.mock('../shared', () => ({
  isGitRepository: isGitRepositoryMock,
  runGit: runGitMock,
}))

vi.mock('../../../services/git/primary-remote', () => ({
  resolvePrimaryRemoteResult: resolvePrimaryRemoteResultMock,
}))

// The routing check reads the folder's real Git config; git-token-fetch.integration.test.ts runs it.
vi.mock('../../../adapters/pi/pull-request-tools/pull-request-tools-extension', () => ({
  loadPullRequestTools: async () => ({ pushRoutingRefusal: async () => null }),
}))

const { pushCurrentBranch } = await import('../push-service')

function result(
  code: number,
  stdout = '',
  stderr = '',
  metadata: { readonly executionFailed?: boolean } = {},
) {
  return { code, stdout, stderr, ...metadata }
}

describe('pushCurrentBranch sign-in', () => {
  beforeEach(() => {
    isGitRepositoryMock.mockReset().mockResolvedValue(true)
    runGitMock.mockReset()
  })

  // push-service.ts pushed with Git's own sign-in only, so a TanStack Source token saved in
  // Settings never reached the push before a create.
  it("presents the sign-in's token for the one push URL, beside the pin, and its advice", async () => {
    let pushed = 0
    runGitMock.mockImplementation(async (_path: string, args: string[]) => {
      const command = args.join(' ')
      if (command === 'symbolic-ref --quiet --short HEAD') return result(0, 'feature\n')
      if (command.startsWith('for-each-ref --format=%(upstream:remotename)')) {
        return result(0, 'origin\0refs/heads/feature\n')
      }
      if (command === 'remote get-url --push --all origin') {
        return result(0, 'https://source.example.test/@acme/app.git\n')
      }
      pushed += 1
      if (args.includes('push')) return pushed === 1 ? result(0) : result(1, '', 'denied')
      throw new Error(`Unexpected Git command: ${command}`)
    })
    const pin = {
      sourceBranch: 'feature',
      remote: 'origin',
      branch: 'feature',
      pushUrls: ['https://source.example.test/@acme/app.git'],
      replacesUpstream: false,
    }
    const signIn = vi.fn(async () => ({
      credential: { host: 'source.example.test', token: 'tsp_saved' },
      advice: null,
    }))

    await expect(pushCurrentBranch('/repo', undefined, pin, signIn)).resolves.toMatchObject({
      ok: true,
    })
    expect(signIn).toHaveBeenCalledWith('/repo', 'https://source.example.test/@acme/app.git')
    const pushCall = runGitMock.mock.calls.find(([, args]) => args.includes('push'))
    const helperKey = 'credential.https://source.example.test.helper'
    expect(pushCall?.[2]?.env).toMatchObject({
      GIT_TERMINAL_PROMPT: '0',
      GIT_CONFIG_COUNT: '3',
      GIT_CONFIG_KEY_0: 'url.https://source.example.test/@acme/app.git.insteadOf',
      GIT_CONFIG_KEY_1: helperKey,
      GIT_CONFIG_VALUE_1: '',
      GIT_CONFIG_KEY_2: helperKey,
      OPENWAGGLE_GIT_HOST_TOKEN: 'tsp_saved',
    })
    expect(pushCall?.[1]?.join(' ')).not.toContain('tsp_saved')

    const advice = 'Save a token for source.example.test in Settings.'
    await expect(
      pushCurrentBranch('/repo', undefined, pin, async () => ({ credential: null, advice })),
    ).resolves.toEqual({ ok: false, code: 'push-failed', message: `denied ${advice}` })
  })

  // push-service.ts ran the push whatever the sign-in said, on Git's own sign-in after a refusal.
  it('runs no push when the sign-in refuses it, and says why', async () => {
    runGitMock.mockImplementation(async (_path: string, args: string[]) => {
      const command = args.join(' ')
      if (command === 'symbolic-ref --quiet --short HEAD') return result(0, 'feature\n')
      if (command.startsWith('for-each-ref --format=%(upstream:remotename)')) {
        return result(0, 'origin\0refs/heads/feature\n')
      }
      if (command === 'remote get-url --push --all origin') {
        return result(0, 'https://source.example.test/@acme/app.git\n')
      }
      throw new Error(`Unexpected Git command: ${command}`)
    })
    const refusal = 'OpenWaggle sends writes to acme/app as mona, and src gave no token for mona.'
    const pin = {
      sourceBranch: 'feature',
      remote: 'origin',
      branch: 'feature',
      pushUrls: ['https://source.example.test/@acme/app.git'],
      replacesUpstream: false,
    }

    await expect(
      pushCurrentBranch('/repo', undefined, pin, async () => ({
        credential: null,
        advice: null,
        refusal,
      })),
    ).resolves.toEqual({ ok: false, code: 'push-failed', message: refusal })
    expect(runGitMock.mock.calls.some(([, args]) => args.includes('push'))).toBe(false)
  })
})
