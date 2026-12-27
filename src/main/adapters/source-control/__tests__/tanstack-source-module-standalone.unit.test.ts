import { afterEach, describe, expect, it, vi } from 'vitest'

/*
 * The standalone commands' bundle (`cli-main.js`, ADR 0095) sets `__OW_STANDALONE_COMMANDS__`.
 * Such a command never reads a TanStack Source request, so its load of the module refuses, and
 * the build drops the peers it would hand over (tanstack-source-module.ts).
 */

const MODULE = '../tanstack-source-module/tanstack-source-module'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

async function loaderIn(standalone: boolean) {
  vi.stubGlobal('__OW_STANDALONE_COMMANDS__', standalone)
  vi.resetModules()
  return import(MODULE)
}

describe('the TanStack Source module in a standalone command', () => {
  it('refuses to load, saying the Session Host reads TanStack Source requests', async () => {
    const loader = await loaderIn(true)

    await expect(loader.loadTanstackSource()).rejects.toThrow(
      loader.TANSTACK_SOURCE_STANDALONE_REFUSAL,
    )
  })

  it('loads in the desktop app and the Session Host', async () => {
    const loader = await loaderIn(false)

    await expect(loader.loadTanstackSource()).resolves.toHaveProperty(
      'createTanstackSourceChangeRequests',
    )
  })
})
