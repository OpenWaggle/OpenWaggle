import { afterEach, describe, expect, it, vi } from 'vitest'

/*
 * The standalone commands' bundle (`cli-main.js`, ADR 0095) sets `__OW_STANDALONE_COMMANDS__`.
 * Such a command never reads a pull or merge request, so it loads no driver and the build leaves
 * their loading and credential wiring out of it (change-request-provider-runtime.ts).
 */

const TARGET = {
  repository: { provider: 'github', host: 'github.com', owner: 'acme', repository: 'app' },
  number: 7,
} as const

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

async function runtimeIn(standalone: boolean) {
  vi.stubGlobal('__OW_STANDALONE_COMMANDS__', standalone)
  vi.resetModules()
  const providers = await import('../change-request-provider-runtime')
  const service = await import('../change-request-service-runtime')
  return { ...providers, ...service }
}

describe('change requests in a standalone command', () => {
  it('load no GitLab or TanStack Source driver', async () => {
    const runtime = await runtimeIn(true)

    await expect(runtime.loadGitlabDriver()).rejects.toThrow(
      runtime.STANDALONE_CHANGE_REQUESTS_REFUSAL,
    )
    await expect(runtime.loadTanstackSourceDriver()).rejects.toThrow(
      runtime.STANDALONE_CHANGE_REQUESTS_REFUSAL,
    )
  })

  it('answer every service call unavailable, without the GitHub module', async () => {
    const runtime = await runtimeIn(true)

    await expect(runtime.changeRequestService().detail(TARGET)).resolves.toMatchObject({
      ok: false,
      code: 'unknown',
    })
    await expect(runtime.githubTokenLogin('github.com', 'not-a-token')).resolves.toMatchObject({
      ok: false,
    })
  })

  it('load the drivers in the desktop app and the Session Host', async () => {
    const runtime = await runtimeIn(false)

    await expect(runtime.loadGitlabDriver()).resolves.toHaveProperty('id', 'gitlab')
  })
})
