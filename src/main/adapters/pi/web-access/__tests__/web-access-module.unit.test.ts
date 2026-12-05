import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { MainLazyModuleFileRuntime } from '../../../../utils/main-lazy-module-file'
import { undiciModule } from '../../../undici/undici'
import { loadWebAccessModule } from '../web-access-module'
import type { WebAccessPackage } from '../web-access-module-contract'
import {
  WEB_ACCESS_MODULE_FILE_NAME,
  WEB_ACCESS_PEER_PACKAGES,
  type WebAccessPeers,
} from '../web-access-module-file'
import { provideWebAccessPeers, webAccessPeer } from '../web-access-module-peers'

const WEB_ACCESS: WebAccessPackage = { createWebAccessExtension: () => () => undefined }

const warnings = vi.hoisted<{ calls: { message: string; data: unknown }[] }>(() => ({ calls: [] }))

vi.mock('../../../../logger', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../../logger')>()
  return {
    ...original,
    createLogger: (namespace: string) => ({
      ...original.createLogger(namespace),
      warn: (message: string, data?: unknown) => {
        warnings.calls.push({ message, data })
      },
    }),
  }
})

// The emitted undici file, which only a built app has.
vi.mock('../../../undici/undici', async () => {
  const undici = await import('undici')
  return { undiciModule: vi.fn(() => ({ ...undici })) }
})

function runtime(overrides: Partial<MainLazyModuleFileRuntime> & { exports?: unknown } = {}) {
  const deferred: (() => void)[] = []
  const handed: WebAccessPeers[] = []
  const exports = overrides.exports ?? {
    loadWebAccess: (peers: WebAccessPeers) => {
      handed.push(peers)
      return Promise.resolve(WEB_ACCESS)
    },
  }
  const requireFile = vi.fn(overrides.requireFile ?? (() => exports))
  const flushCompileCache = vi.fn(overrides.flushCompileCache ?? (() => undefined))
  return {
    deferred,
    handed,
    requireFile,
    flushCompileCache,
    runtime: {
      requireFile,
      flushCompileCache,
      defer: (work: () => void) => {
        deferred.push(work)
      },
    } satisfies MainLazyModuleFileRuntime,
  }
}

describe('loading the emitted web access module', () => {
  it('requires the file beside the main bundle and returns the fork it loads', async () => {
    const node = runtime()

    await expect(loadWebAccessModule(undefined, node.runtime)).resolves.toBe(WEB_ACCESS)

    const [file] = node.requireFile.mock.calls[0] ?? []
    expect(path.basename(String(file))).toBe(WEB_ACCESS_MODULE_FILE_NAME)
    expect(path.isAbsolute(String(file))).toBe(true)
  })

  // The file bundles none of these: an import of one it was not handed would be undefined.
  it('hands the file every peer package, each with the exports the fork imports', async () => {
    const node = runtime()

    await loadWebAccessModule('/app/out/main/web-access-module.js', node.runtime)

    const [peers] = node.handed
    expect(Object.keys(peers ?? {}).sort()).toEqual([...WEB_ACCESS_PEER_PACKAGES].sort())
    expect(peers?.typebox).toHaveProperty('Type')
    expect(peers?.['@earendil-works/pi-coding-agent']).toHaveProperty('buildSessionContext')
    expect(peers?.['@earendil-works/pi-coding-agent']).toHaveProperty('getAgentDir')
    expect(peers?.['@earendil-works/pi-coding-agent']).toHaveProperty('resizeImage')
    expect(peers?.['@earendil-works/pi-ai']).toHaveProperty('clampThinkingLevel')
    expect(peers?.['@earendil-works/pi-ai/compat']).toHaveProperty('complete')
    expect(peers?.['@earendil-works/pi-ai/compat']).toHaveProperty('completeSimple')
    expect(peers?.undici).toHaveProperty('EnvHttpProxyAgent')
    expect(peers?.undici).toHaveProperty('fetch')
  })

  // A Session loads the fork with its extensions; only a Gemini Web read imports undici.
  it("hands the file the process's undici, loaded when the fork first imports it", async () => {
    const node = runtime()

    await loadWebAccessModule('/app/out/main/web-access-module.js', node.runtime)

    expect(undiciModule).not.toHaveBeenCalled()
    const undici = node.handed[0]?.undici
    expect(undici).toBe(vi.mocked(undiciModule).mock.results[0]?.value)
    expect(undiciModule).toHaveBeenCalledOnce()
  })

  // The fork's Gemini Web reader catches a failed import of undici and falls back without a word.
  it('logs an undici that cannot be loaded, and fails the import that asked for it', async () => {
    const node = runtime()
    await loadWebAccessModule('/app/out/main/web-access-module.js', node.runtime)
    vi.mocked(undiciModule).mockImplementationOnce(() => {
      throw new Error("Cannot find module '/app/out/main/undici-module.js'")
    })

    expect(() => node.handed[0]?.undici).toThrow('Cannot find module')

    expect(warnings.calls).toEqual([
      {
        message: 'Could not load undici for web search; Gemini Web reads use the default fetch',
        data: { error: "Cannot find module '/app/out/main/undici-module.js'" },
      },
    ])
  })

  // A Session Host is killed, never exits: without this write it would compile the file on every start.
  it('writes the compile cache after the load, off the path of the Run that asked', async () => {
    const node = runtime()

    await loadWebAccessModule('/app/out/main/web-access-module.js', node.runtime)

    expect(node.flushCompileCache).not.toHaveBeenCalled()
    for (const work of node.deferred) work()
    expect(node.flushCompileCache).toHaveBeenCalledTimes(1)
  })

  it('keeps the fork when the compile cache cannot be written', async () => {
    const node = runtime({
      flushCompileCache: () => {
        throw new Error('EACCES')
      },
    })

    await expect(
      loadWebAccessModule('/app/out/main/web-access-module.js', node.runtime),
    ).resolves.toBe(WEB_ACCESS)
    expect(() => {
      for (const work of node.deferred) work()
    }).not.toThrow()
  })

  it('refuses a file that is not the module the build emits', async () => {
    const node = runtime({ exports: { createWebAccessExtension: () => undefined } })

    await expect(
      loadWebAccessModule('/app/out/main/web-access-module.js', node.runtime),
    ).rejects.toThrow('/app/out/main/web-access-module.js is not the web access module')
    expect(node.deferred).toEqual([])
  })

  it('reports a file the build did not emit', async () => {
    const node = runtime({
      requireFile: () => {
        throw new Error("Cannot find module '/app/out/main/web-access-module.js'")
      },
    })

    await expect(
      loadWebAccessModule('/app/out/main/web-access-module.js', node.runtime),
    ).rejects.toThrow('Cannot find module')
  })
})

describe('the peer packages inside the emitted file', () => {
  it('gives each import the package the main bundle handed over, and nothing before that', () => {
    expect(() => webAccessPeer('typebox')).toThrow(
      'imported typebox before the main bundle handed it over',
    )

    const typebox = { Type: {} }
    provideWebAccessPeers({
      '@earendil-works/pi-ai': {},
      '@earendil-works/pi-ai/compat': {},
      '@earendil-works/pi-coding-agent': {},
      typebox,
      undici: {},
    })

    expect(webAccessPeer('typebox')).toBe(typebox)
  })
})
