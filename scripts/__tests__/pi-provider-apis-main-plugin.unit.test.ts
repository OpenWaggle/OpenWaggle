import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'
import { PI_PROVIDER_APIS_MODULE_FILE_NAME } from '../../src/main/adapters/pi/provider-apis/pi-provider-apis-module-file'
import { MAIN_LAZY_MODULES } from '../vite/main-lazy-modules'
import {
  PI_PROVIDER_APIS_LAZY_MODULE,
  PI_PROVIDER_APIS_PLAN,
  sdkPeerSource,
} from '../vite/pi-provider-apis-lazy-module'
import {
  apiStandInSource,
  mainBundleSource,
  piProviderApisMainPlugin,
} from '../vite/pi-provider-apis-main-plugin'
import type { PiProviderApisPlan } from '../vite/pi-provider-apis-plan'

const DIST = '/repo/node_modules/.bun/pi-ai@1.0.0/node_modules/@earendil-works/pi-ai/dist'

const PLAN: PiProviderApisPlan = {
  apiImports: [{ importer: 'api/completions.lazy.js', file: 'api/completions.js' }],
  apis: ['api/completions.js'],
  owned: ['api/completions.js', 'api/completions-only.js'],
  shared: ['models.js'],
  imported: ['openai'],
}

/** A plugin context whose `error` throws, as a build's does, and whose `resolve` finds `id`. */
function context(id: string | null = null) {
  return {
    error: (message: unknown) => {
      throw new Error(String(message))
    },
    resolve: vi.fn(async () => (id === null ? null : { id })),
  }
}

function plugin() {
  const main = piProviderApisMainPlugin(PLAN, DIST)
  return {
    resolve: (source: string, importer: string, resolved: string | null) =>
      main.resolveId.handler.call(
        fromPartial<ThisParameterType<typeof main.resolveId.handler>>(context(resolved)),
        source,
        importer,
        fromPartial({}),
      ),
    load: (id: string) =>
      main.load.call(fromPartial<ThisParameterType<typeof main.load>>(context()), id),
    end: (error?: Error) =>
      main.buildEnd.call(fromPartial<ThisParameterType<typeof main.buildEnd>>(context()), error),
  }
}

describe("Pi's provider APIs as a main lazy module", () => {
  it('is emitted beside the main bundle as pi-provider-apis-module.js', () => {
    expect(MAIN_LAZY_MODULES).toContain(PI_PROVIDER_APIS_LAZY_MODULE)
    expect(PI_PROVIDER_APIS_LAZY_MODULE.fileName).toBe(PI_PROVIDER_APIS_MODULE_FILE_NAME)
  })

  // The split of the installed pi-ai: the registry and catalogs stay, each API's request code goes.
  it("owns the request code of pi-ai's APIs, and none of what registers them", () => {
    const { owned, shared } = PI_PROVIDER_APIS_PLAN

    expect(owned).toEqual(
      expect.arrayContaining([
        'api/anthropic-messages.js',
        'api/google-interactions.js',
        'api/openai-completions.js',
        'api/openrouter-chat-images.js',
      ]),
    )
    for (const kept of ['index.js', 'models.js', 'api/lazy.js', 'api/openai-responses.js']) {
      expect(owned).not.toContain(kept)
    }
    expect(shared).toContain('models.js')
  })
})

describe("the main build's imports of pi-ai's provider APIs", () => {
  it("resolves an `import()` of an API by the module the plan read it in to the file's loader", async () => {
    const main = plugin()

    await expect(
      main.resolve(
        './completions.js',
        `${DIST}/api/completions.lazy.js`,
        `${DIST}/api/completions.js`,
      ),
    ).resolves.toBe('\0openwaggle-pi-provider-api:api/completions.js')
    expect(main.load('\0openwaggle-pi-provider-api:api/completions.js')).toEqual({
      code: apiStandInSource('api/completions.js'),
      moduleType: 'js',
    })
  })

  it('leaves every other import of pi-ai to the resolver', async () => {
    const main = plugin()

    await expect(
      main.resolve('./lazy.js', `${DIST}/api/completions.lazy.js`, `${DIST}/api/lazy.js`),
    ).resolves.toEqual({ id: `${DIST}/api/lazy.js` })
    await expect(main.resolve('./completions.js', `${DIST}/api/other.js`, null)).resolves.toBeNull()
  })

  it('fails when the main bundle imports a module the file holds', () => {
    const main = plugin()

    expect(() => main.load(`${DIST}/api/completions-only.js`)).toThrow(
      /imports pi-ai's api\/completions-only\.js, which pi-provider-apis-module\.js holds/u,
    )
    expect(main.load(`${DIST}/models.js`)).toBeNull()
  })

  it("fails when the main bundle imports a module of pi-ai's from outside the dist the plan read", () => {
    const other = '/repo/node_modules/@earendil-works/pi-ai/dist/models.js'

    expect(() => plugin().load(other)).toThrow(
      `The main bundle imports ${other}, a module of pi-ai's that is not under ${DIST}`,
    )
  })

  it('writes the module that hands the file the modules and SDK stand-ins it imports', () => {
    const source = mainBundleSource(PLAN, DIST)

    expect(source).toContain(
      `"@earendil-works/pi-ai/dist/models.js": () => require("${DIST}/models.js"),`,
    )
    expect(source).toContain('"openai": () => require("openwaggle-pi-ai-import:openai"),')
    // Each is required when the file asks, never as this module loads.
    expect(source).not.toMatch(/^import /mu)
  })

  // Alone, either builds, and fails only on the first request through that API.
  it('fails a build that loaded the APIs from the file without handing it its modules', async () => {
    const main = plugin()
    await main.resolve(
      './completions.js',
      `${DIST}/api/completions.lazy.js`,
      `${DIST}/api/completions.js`,
    )

    expect(() => main.end()).toThrow(
      'The main build changed only part of pi-ai for pi-provider-apis-module.js: it did not reach pi-provider-apis-main-bundle.ts',
    )
    expect(() => plugin().end()).not.toThrow()
  })
})

describe("the file's stand-ins of the provider SDKs", () => {
  // pi-ai's modules are ES modules of a "type": "module" package: their default import of a
  // CommonJS stand-in would be its whole exports object.
  it('export each name Pi imports, the default as a default export', () => {
    const source = sdkPeerSource('openai', ['default', 'AzureOpenAI'])

    expect(source).toContain('const sdk = piProviderApisPeer("openai");')
    expect(source).toContain('export default sdk.default;')
    expect(source).toContain('export const AzureOpenAI = sdk.AzureOpenAI;')
    expect(source).not.toContain('module.exports')
  })
})
