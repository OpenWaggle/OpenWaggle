import path from 'node:path'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'
import { loadNetworkProxyModule, readNetworkProxyState } from '../network-proxy-module'
import { NETWORK_PROXY_MODULE_FILE_NAME } from '../../../utils/main-lazy-module-file-names'
import { NETWORK_PROXY_PEER_SOURCES, type NetworkProxyPeers } from '../network-proxy-module-file'
import { networkProxyPeer, provideNetworkProxyPeers } from '../network-proxy-module-peers'

const undici = vi.hoisted(() => ({ loads: 0 }))

vi.mock('../../undici/undici', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../undici/undici')>()
  return {
    ...original,
    loadUndici: () => {
      undici.loads += 1
      return original.loadUndici()
    },
  }
})

function runtime(exports: unknown) {
  const requireFile = vi.fn((_file: string) => exports)
  return {
    requireFile,
    runtime: { requireFile, flushCompileCache: () => undefined, defer: () => undefined },
  }
}

describe('the network proxy module loader', () => {
  it('requires the file beside the main bundle and hands it every peer', async () => {
    const handed: NetworkProxyPeers[] = []
    const api = { activeHostProxy: () => null }
    const node = runtime({
      loadNetworkProxy: (peers: NetworkProxyPeers) => {
        handed.push(peers)
        return Promise.resolve(api)
      },
    })

    await expect(loadNetworkProxyModule(undefined, node.runtime)).resolves.toBe(api)
    expect(node.requireFile).toHaveBeenCalledWith(
      path.join(path.resolve('src/main/adapters/network-proxy'), NETWORK_PROXY_MODULE_FILE_NAME),
    )
    expect(Object.keys(handed[0] ?? {}).toSorted()).toEqual(
      [...NETWORK_PROXY_PEER_SOURCES].toSorted(),
    )
  })

  it('refuses a file that is not the module the build emits', async () => {
    const node = runtime({ activeHostProxy: () => null })

    await expect(
      loadNetworkProxyModule('/app/out/main/network-proxy-module.js', node.runtime),
    ).rejects.toThrow('/app/out/main/network-proxy-module.js is not the network proxy module')
  })
})

describe('the peers inside the emitted file', () => {
  it('gives each import the module the main bundle handed over, and nothing before that', () => {
    expect(() => networkProxyPeer('src/main/logger.ts')).toThrow(
      'imported src/main/logger.ts before the main bundle handed it over',
    )

    const logger = { createLogger: () => undefined }
    provideNetworkProxyPeers(fromPartial<NetworkProxyPeers>({ 'src/main/logger.ts': logger }))

    expect(networkProxyPeer('src/main/logger.ts')).toBe(logger)
  })
})

// ADR 0107: undici loads with a proxy, not with Settings showing that there is none.
it('reads the Settings state without loading undici', async () => {
  await expect(readNetworkProxyState()).resolves.toMatchObject({ active: null })

  expect(undici.loads).toBe(0)
})
