/**
 * Helpers for quick-installer-download-retry.unit.test.ts: local servers and a runner for the
 * installer's curl_with_retry.
 */
import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const RESOLUTION_START = '# BEGIN TESTABLE RELEASE RESOLUTION'
const RESOLUTION_END = '# END TESTABLE RELEASE RESOLUTION'
export const ASSET_BODY = 'openwaggle-dmg-bytes'
export const ASSET_PATH = '/openwaggle-arm64.dmg'
export const REDIRECT_PATH = '/download'
export const MISSING_REDIRECT_PATH = '/download-missing'
export const DROP_PATH = '/drops'
export const DROP_ONCE_PATH = '/drops-once'
export const HTTP_ERROR_EXIT = 22
export const CONNECTION_REFUSED_EXIT = 7
export const PARTIAL_TRANSFER_EXIT = 18

function releaseResolution(source: string) {
  const start = source.indexOf(RESOLUTION_START)
  const end = source.indexOf(RESOLUTION_END)
  if (start < 0 || end <= start) throw new Error('Installer release resolution was not found.')
  return source.slice(start + RESOLUTION_START.length, end)
}

export interface FlakyServer {
  readonly origin: string
  readonly requestCount: (path: string) => number
  readonly close: () => Promise<void>
}

/**
 * Answers `ASSET_PATH` with `failureStatus` for its first `failures` requests, then the asset.
 * `REDIRECT_PATH` redirects there, as github.com redirects a release asset to its storage, and
 * `DROP_PATH` promises a body and drops the connection after a few bytes of it; `DROP_ONCE_PATH`
 * does that on its first request only, then serves the whole asset.
 */
export async function startServer(failures: number, failureStatus: number) {
  const requests = new Map<string, number>()
  const server = http.createServer((request, response) => {
    const url = request.url ?? ''
    const count = (requests.get(url) ?? 0) + 1
    requests.set(url, count)
    if (url === REDIRECT_PATH) {
      response.writeHead(302, { location: ASSET_PATH })
      response.end()
      return
    }
    if (url === MISSING_REDIRECT_PATH) {
      response.writeHead(302, { location: '/missing' })
      response.end()
      return
    }
    if (url === '/missing') {
      response.writeHead(404, { 'content-type': 'text/plain' })
      response.end('not found')
      return
    }
    if (url === DROP_PATH || (url === DROP_ONCE_PATH && count === 1)) {
      // More bytes than the asset, so a retry that did not start the file over would leave them.
      const partial = url === DROP_ONCE_PATH ? 'x'.repeat(100) : ASSET_BODY.slice(0, 3)
      response.writeHead(200, { 'content-length': String(partial.length * 10) })
      // Drop only once the start of the body is on the wire, so curl sees a cut transfer (18).
      response.write(partial, () => response.socket?.destroy())
      return
    }
    if (url === ASSET_PATH && count <= failures) {
      response.writeHead(failureStatus, { 'content-type': 'text/plain' })
      response.end('upstream error')
      return
    }
    response.writeHead(200, { 'content-type': 'application/octet-stream' })
    response.end(ASSET_BODY)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address: AddressInfo | string | null = server.address()
  if (address === null || typeof address === 'string') throw new Error('Server has no TCP address.')
  return {
    origin: `http://127.0.0.1:${address.port}`,
    requestCount: (requestPath: string) => requests.get(requestPath) ?? 0,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}

export interface TunnelProxy {
  readonly url: string
  readonly connectCount: () => number
  readonly close: () => Promise<void>
}

/** A proxy that answers each CONNECT with `answer` and then drops the tunnel. */
export async function startTunnelProxy(answer: string) {
  let connects = 0
  const proxy = http.createServer()
  proxy.on('connect', (_request, socket) => {
    connects += 1
    socket.end(`${answer}\r\n\r\n`)
    // Read to the end, so the half-closed socket closes and the proxy can shut down.
    socket.resume()
  })
  await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve))
  const address: AddressInfo | string | null = proxy.address()
  if (address === null || typeof address === 'string') throw new Error('Proxy has no TCP address.')
  return {
    url: `http://127.0.0.1:${address.port}`,
    connectCount: () => connects,
    close: () => new Promise<void>((resolve) => proxy.close(() => resolve())),
  }
}

interface InstallerRun {
  readonly retries?: number
  /** Arguments for curl_with_retry after the URL's own flags. */
  readonly curlArgs?: readonly string[]
  /** A folder put first on PATH, to stand in for the system curl. */
  readonly pathPrefix?: string
  /** Shell run after the installer's functions load and before the download. */
  readonly before?: string
  /** Shell run after the download returns. */
  readonly after?: string
}

const PROXY_VARIABLES = new Set(['http_proxy', 'https_proxy', 'all_proxy', 'no_proxy'])

function withoutProxy(env: NodeJS.ProcessEnv) {
  return Object.fromEntries(
    Object.entries(env).filter(([name]) => !PROXY_VARIABLES.has(name.toLowerCase())),
  )
}

export async function downloadWithInstallerRetry(
  url: string,
  tmpdir: string,
  run: InstallerRun = {},
) {
  const source = await fs.readFile('scripts/install.sh', 'utf8')
  const script = `set -euo pipefail
${releaseResolution(source)}
${run.retries === undefined ? '' : `CURL_RETRY_LIMIT=${String(run.retries)}`}
${run.before ?? ''}
curl_with_retry -fsSL "$@"
${run.after ?? ''}`
  return execFileAsync(
    'bash',
    ['-c', script, 'installer-download-retry-test', ...(run.curlArgs ?? []), url],
    {
      env: {
        ...withoutProxy(process.env),
        // The local servers are reached directly, whatever proxy or curlrc the developer has.
        CURL_HOME: tmpdir,
        TMPDIR: tmpdir,
        PATH:
          run.pathPrefix === undefined ? process.env.PATH : `${run.pathPrefix}:${process.env.PATH}`,
      },
    },
  )
}

/**
 * A curl that behaves like macOS 27.3's, and more: once `--retry` is among its arguments, every
 * failure exits 0 even with `--fail`. The real one hides only the failures it does not retry,
 * such as a 404, which is the case this pins.
 */
export async function writeCurlHidingErrorsUnderRetry(folder: string) {
  const shim = path.join(folder, 'curl')
  await fs.writeFile(
    shim,
    `#!/bin/bash
case " $* " in
  *" --retry "*) /usr/bin/env -i PATH=/usr/bin:/bin curl "$@" || true ;;
  *) exec /usr/bin/env -i PATH=/usr/bin:/bin curl "$@" ;;
esac
`,
    { mode: 0o755 },
  )
}
