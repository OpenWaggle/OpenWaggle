/**
 * The Host-wide proxy inside a bundle built with OpenWaggle's main configuration (ADR 0107). The
 * main build keeps its code in a file of its own beside the main bundle
 * (scripts/vite/network-proxy-lazy-module.ts), loaded only once a proxy is set, and that code makes
 * undici's `fetch` the global one over a dispatcher that sends through the proxy, after the undici
 * loader has put Node's fetch dispatcher back (src/main/adapters/undici/undici-module.ts). Only a
 * real Node or Electron shows the two together, so this shows that nothing earlier loaded the
 * file, then sets a proxy and sends a request with the global `fetch` to a host that resolves
 * nowhere: only the proxy can reach it. Last of the smoke, since it replaces the global `fetch`.
 */
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { NETWORK_PROXY_MODULE_FILE_NAME } from '../../src/main/adapters/network-proxy/network-proxy-module-file'
import { startForwardProxy } from '../../src/main/test-support/forward-proxy'
import { loadedModuleExports } from './pi-main-bundle-smoke-loaded-modules'

const TARGET_HOST = 'model.invalid'

function smokeFailure(message: string) {
  return new Error(`Pi main bundle smoke: ${message}`)
}

async function listen(server: Server) {
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve)
  })
  const address: AddressInfo | string | null = server.address()
  if (address === null || typeof address === 'string') throw smokeFailure('no loopback port')
  return address.port
}

export async function checkBundledNetworkProxy(bundleDirectory: string) {
  const { loadedNetworkProxy, setHostProxySetting } =
    await import('../../src/main/adapters/network-proxy/network-proxy-module')
  await setHostProxySetting(undefined)
  if (loadedModuleExports(bundleDirectory, NETWORK_PROXY_MODULE_FILE_NAME) !== null) {
    throw smokeFailure(`${NETWORK_PROXY_MODULE_FILE_NAME} loaded with no proxy set`)
  }
  const target = createServer((request, response) => {
    response.end(`${request.method ?? ''} ${request.headers.host ?? ''}`)
  })
  const targetPort = await listen(target)
  const proxy = await startForwardProxy({ route: () => ({ host: '127.0.0.1', port: targetPort }) })
  try {
    await setHostProxySetting(proxy.origin)
    if (loadedModuleExports(bundleDirectory, NETWORK_PROXY_MODULE_FILE_NAME) === null) {
      throw smokeFailure(`setting a proxy did not load ${NETWORK_PROXY_MODULE_FILE_NAME}`)
    }
    const response = await globalThis.fetch(`http://${TARGET_HOST}/v1/models`)
    const answer = await response.text()
    if (answer !== `GET ${TARGET_HOST}` || proxy.forwarded.length !== 1) {
      throw smokeFailure(
        `the global fetch through the proxy was answered ${JSON.stringify(answer)}`,
      )
    }
    await setHostProxySetting(undefined)
    if (loadedNetworkProxy()?.activeHostProxy() !== null) {
      throw smokeFailure('clearing the proxy left one active')
    }
    return `one request with the global fetch through ${NETWORK_PROXY_MODULE_FILE_NAME}'s proxy, loaded only once a proxy was set`
  } finally {
    await setHostProxySetting(undefined)
    await proxy.close()
    await new Promise((resolve) => target.close(resolve))
  }
}
