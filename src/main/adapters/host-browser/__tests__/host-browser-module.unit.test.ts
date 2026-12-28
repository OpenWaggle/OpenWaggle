import path from 'node:path'
import * as NodeServices from '@effect/platform-node/NodeServices'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { describe, expect, it, vi } from 'vitest'
import {
  BrowserPreviewActionRefusedError,
  type BrowserPreviewAutomationServiceShape,
} from '../../../ports/browser-preview-automation-service'
import type { SettingsServiceShape } from '../../../services/settings-service'
import {
  HOST_BROWSER_UNAVAILABLE,
  type HostBrowserApi,
  loadHostBrowser,
  loadHostBrowserModule,
  makeLazyHostHeadlessBrowser,
} from '../host-browser-module'
import { HOST_BROWSER_MODULE_FILE_NAME } from '../../../utils/main-lazy-module-file-names'
import {
  HOST_BROWSER_PEER_PACKAGES,
  HOST_BROWSER_PEER_SOURCES,
  type HostBrowserPeers,
} from '../host-browser-module-file'
import { hostBrowserPeer, provideHostBrowserPeers } from '../host-browser-module-peers'

function runtime(exports: unknown) {
  const requireFile = vi.fn((_file: string) => exports)
  return {
    requireFile,
    runtime: { requireFile, flushCompileCache: () => undefined, defer: () => undefined },
  }
}

const settings = fromPartial<SettingsServiceShape>({})

function lazyBrowser(load: () => Promise<HostBrowserApi>) {
  return makeLazyHostHeadlessBrowser({ root: () => '/state/host-browser', settings, load }).pipe(
    Effect.provide(NodeServices.layer),
  )
}

describe('the Session Host browser module loader', () => {
  it('requires the file beside the main bundle and hands it every peer', async () => {
    const handed: HostBrowserPeers[] = []
    const api = { runBrowserCli: () => Effect.succeed(0) }
    const node = runtime({
      loadHostBrowser: (peers: HostBrowserPeers) => {
        handed.push(peers)
        return Promise.resolve(api)
      },
    })

    await expect(loadHostBrowserModule(undefined, node.runtime)).resolves.toBe(api)
    expect(node.requireFile).toHaveBeenCalledWith(
      path.join(path.resolve('src/main/adapters/host-browser'), HOST_BROWSER_MODULE_FILE_NAME),
    )
    expect(Object.keys(handed[0] ?? {}).toSorted()).toEqual(
      [...HOST_BROWSER_PEER_SOURCES, ...HOST_BROWSER_PEER_PACKAGES].toSorted(),
    )
  })

  it('refuses a file that is not the module the build emits', async () => {
    const node = runtime({ runBrowserCli: () => undefined })

    await expect(
      loadHostBrowserModule('/app/out/main/host-browser-module.js', node.runtime),
    ).rejects.toThrow('/app/out/main/host-browser-module.js is not the Session Host browser module')
  })

  // Outside a built app, such as here, the loader imports the source the file is built from.
  it('imports the browser itself when no build emitted the file', async () => {
    const api = await loadHostBrowser()

    expect(typeof api.makeHostHeadlessBrowser).toBe('function')
    expect(typeof api.runBrowserCli).toBe('function')
    expect(await loadHostBrowser()).toBe(api)
  })
})

describe('the headless browser the agent tools reach', () => {
  it('loads nothing until a tool call needs it, then builds the browser once', async () => {
    const service = fromPartial<BrowserPreviewAutomationServiceShape>({})
    const close = vi.fn(() => Effect.void)
    const makeHostHeadlessBrowser = vi.fn(() => Effect.succeed({ service, close }))
    const load = vi.fn(async () => fromPartial<HostBrowserApi>({ makeHostHeadlessBrowser }))

    const result = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const browser = yield* lazyBrowser(load)
          const loadedBefore = load.mock.calls.length
          const first = yield* browser.service
          const second = yield* browser.service
          yield* browser.close
          return { loadedBefore, first, second }
        }),
      ),
    )

    expect(result).toEqual({ loadedBefore: 0, first: service, second: service })
    expect(load).toHaveBeenCalledOnce()
    expect(close).toHaveBeenCalledOnce()
    expect(makeHostHeadlessBrowser).toHaveBeenCalledWith({ root: '/state/host-browser', settings })
  })

  it('closes nothing when no tool call ever loaded it', async () => {
    const load = vi.fn(async () => fromPartial<HostBrowserApi>({}))

    await Effect.runPromise(
      Effect.scoped(Effect.flatMap(lazyBrowser(load), (browser) => browser.close)),
    )

    expect(load).not.toHaveBeenCalled()
  })

  it('answers a call it cannot load with a plain refusal and loads again on the next', async () => {
    const load = vi.fn(async () => {
      throw new Error('Cannot find module host-browser-module.js')
    })

    const errors = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const browser = yield* lazyBrowser(load)
          return [yield* Effect.flip(browser.service), yield* Effect.flip(browser.service)]
        }),
      ),
    )

    expect(errors.map((error) => error.message)).toEqual([
      HOST_BROWSER_UNAVAILABLE,
      HOST_BROWSER_UNAVAILABLE,
    ])
    expect(errors[0]).toBeInstanceOf(BrowserPreviewActionRefusedError)
    expect(load).toHaveBeenCalledTimes(2)
  })
})

describe('the peers inside the emitted file', () => {
  it('gives each import the module the main bundle handed over, and nothing before that', () => {
    expect(() => hostBrowserPeer('src/main/logger.ts')).toThrow(
      'imported src/main/logger.ts before the main bundle handed it over',
    )

    const logger = { createLogger: () => undefined }
    provideHostBrowserPeers(fromPartial<HostBrowserPeers>({ 'src/main/logger.ts': logger }))

    expect(hostBrowserPeer('src/main/logger.ts')).toBe(logger)
  })
})
