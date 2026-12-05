/**
 * undici inside a bundle built with OpenWaggle's main configuration. The main build keeps it in a
 * file of its own beside the main bundle (scripts/vite/undici-lazy-module.ts): OpenWaggle's code
 * loads it through a typed loader and Pi's import of it resolves to a stand-in, each on its first
 * use. Only a bundle shows whether that works, so this shows that nothing earlier in the smoke, Pi's
 * import, its sessions and the web search fork included, loaded the file, then sends a request
 * through the MCP secure fetch to a server on loopback and checks the answer, that the request
 * loaded the file, that the web search fork was handed the same undici
 * (pi-main-bundle-web-access-smoke.ts), and that Node's fetch kept its own dispatcher
 * (pi-main-bundle-undici-dispatcher-smoke.ts).
 */
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { UNDICI_MODULE_FILE_NAME } from '../../src/main/adapters/undici/undici-module-file'
import { loadedModuleExports, loadedPackageFiles } from './pi-main-bundle-smoke-loaded-modules'
import { expectNodeDispatchers, globalDispatchers } from './pi-main-bundle-undici-dispatcher-smoke'
import { checkWebAccessUndici } from './pi-main-bundle-web-access-smoke'

const REQUEST_BODY = 'through-undici-module'

function smokeFailure(message: string) {
  return new Error(`Pi main bundle smoke: ${message}`)
}

/** Answers each request with its method, Host header and body, on 127.0.0.1 only. */
async function loopbackEchoServer() {
  const server = createServer((request, response) => {
    let body = ''
    request.on('data', (chunk: Buffer) => {
      body += chunk.toString()
    })
    request.on('end', () => {
      response.end(`${request.method ?? ''} ${request.headers.host ?? ''} ${body}`)
    })
  })
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve)
  })
  const address: AddressInfo | string | null = server.address()
  if (address === null || typeof address === 'string') throw smokeFailure('no loopback port')
  return { server, origin: `http://127.0.0.1:${String(address.port)}` }
}

function closeServer(server: Server) {
  return new Promise<void>((resolve) => {
    server.close(() => {
      resolve()
    })
  })
}

export async function checkBundledUndici(bundleDirectory: string) {
  const [{ createSecureMcpFetch }, { loadUndici }] = await Promise.all([
    import('../../src/main/adapters/mcp/runtime/secure-fetch'),
    import('../../src/main/adapters/undici/undici'),
  ])
  if (loadedModuleExports(bundleDirectory, UNDICI_MODULE_FILE_NAME) !== null) {
    throw smokeFailure(`${UNDICI_MODULE_FILE_NAME} loaded before an MCP request needed undici`)
  }
  // A build that left Pi's import of undici external (pi-main-bundle-smoke.electron-vite.config.ts)
  // would load the installed package as the bundle is evaluated: the stand-in would go unused and
  // that undici's Agent, not Node's, would be the dispatcher every check below starts from.
  if (loadedPackageFiles(bundleDirectory, 'undici').length > 0) {
    throw smokeFailure('the bundle required the installed undici, which the main bundle never does')
  }
  const dispatchers = globalDispatchers()
  const { server, origin } = await loopbackEchoServer()
  const fetch = createSecureMcpFetch({ baseUrl: new URL(`${origin}/mcp`), allowPlainHttp: true })
  try {
    const response = await fetch(`${origin}/mcp`, { method: 'POST', body: REQUEST_BODY })
    const answer = await response.text()
    const expected = `POST ${new URL(origin).host} ${REQUEST_BODY}`
    if (answer !== expected) {
      throw smokeFailure(`the MCP secure fetch was answered ${JSON.stringify(answer)}`)
    }
    const undici = loadedModuleExports(bundleDirectory, UNDICI_MODULE_FILE_NAME)
    if (undici === null) {
      throw smokeFailure(
        `an MCP request through the secure fetch did not load ${UNDICI_MODULE_FILE_NAME}`,
      )
    }
    const loaded = await loadUndici()
    if (loaded !== undici) {
      throw smokeFailure(
        `the bundle's undici loader gave another undici than ${UNDICI_MODULE_FILE_NAME}`,
      )
    }
    expectNodeDispatchers(loaded, dispatchers, 'after an MCP request loaded undici')
    const webAccess = checkWebAccessUndici(undici)
    return `one MCP request on loopback through ${UNDICI_MODULE_FILE_NAME}, ${webAccess}, Node's fetch kept its dispatcher`
  } finally {
    await fetch.close()
    await closeServer(server)
  }
}
