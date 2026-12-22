import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const execFileAsync = promisify(execFile)
const RESOLUTION_START = '# BEGIN TESTABLE RELEASE RESOLUTION'
const RESOLUTION_END = '# END TESTABLE RELEASE RESOLUTION'
const ASSET_BODY = 'openwaggle-dmg-bytes'
const ASSET_PATH = '/openwaggle-arm64.dmg'
const REDIRECT_PATH = '/download'
const DROP_PATH = '/drops'
const HTTP_ERROR_EXIT = 22
const CONNECTION_REFUSED_EXIT = 7
const PARTIAL_TRANSFER_EXIT = 18

function releaseResolution(source: string) {
  const start = source.indexOf(RESOLUTION_START)
  const end = source.indexOf(RESOLUTION_END)
  if (start < 0 || end <= start) throw new Error('Installer release resolution was not found.')
  return source.slice(start + RESOLUTION_START.length, end)
}

interface FlakyServer {
  readonly origin: string
  readonly requestCount: (path: string) => number
  readonly close: () => Promise<void>
}

/**
 * Answers `ASSET_PATH` with `failureStatus` for its first `failures` requests, then the asset.
 * `REDIRECT_PATH` redirects there, as github.com redirects a release asset to its storage, and
 * `DROP_PATH` promises a body and drops the connection after a few bytes of it.
 */
async function startServer(failures: number, failureStatus: number) {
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
    if (url === DROP_PATH) {
      response.writeHead(200, { 'content-length': String(ASSET_BODY.length * 10) })
      // Drop only once the start of the body is on the wire, so curl sees a cut transfer (18).
      response.write(ASSET_BODY.slice(0, 3), () => response.socket?.destroy())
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

interface TunnelProxy {
  readonly url: string
  readonly connectCount: () => number
  readonly close: () => Promise<void>
}

/** A proxy that answers each CONNECT with `answer` and then drops the tunnel. */
async function startTunnelProxy(answer: string) {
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
}

async function downloadWithInstallerRetry(url: string, tmpdir: string, run: InstallerRun = {}) {
  const source = await fs.readFile('scripts/install.sh', 'utf8')
  const script = `set -euo pipefail
${releaseResolution(source)}
${run.retries === undefined ? '' : `CURL_RETRY_LIMIT=${String(run.retries)}`}
curl_with_retry -fsSL "$@"`
  return execFileAsync(
    'bash',
    ['-c', script, 'installer-download-retry-test', ...(run.curlArgs ?? []), url],
    {
      env: {
        ...process.env,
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
async function writeCurlHidingErrorsUnderRetry(folder: string) {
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

describe('quick installer download retry', () => {
  let server: FlakyServer | undefined
  let proxy: TunnelProxy | undefined
  let tmpdir = ''

  beforeEach(async () => {
    tmpdir = await fs.mkdtemp(path.join(os.tmpdir(), 'installer-retry-'))
  })

  afterEach(async () => {
    await server?.close()
    server = undefined
    await proxy?.close()
    proxy = undefined
    await fs.rm(tmpdir, { recursive: true, force: true })
  })

  async function leftoverFiles() {
    return (await fs.readdir(tmpdir)).filter((name) => name !== 'shim' && name !== 'asset')
  }

  it('retries a transient GitHub 500 instead of aborting the install', async () => {
    server = await startServer(1, 500)

    const result = await downloadWithInstallerRetry(`${server.origin}${ASSET_PATH}`, tmpdir)

    expect(result.stdout).toBe(ASSET_BODY)
    expect(result.stderr).toContain('retrying in 1s')
    expect(server.requestCount(ASSET_PATH)).toBe(2)
    expect(await leftoverFiles()).toEqual([])
  })

  it('retries a rate limit too', async () => {
    server = await startServer(1, 429)

    const result = await downloadWithInstallerRetry(`${server.origin}${ASSET_PATH}`, tmpdir)

    expect(result.stdout).toBe(ASSET_BODY)
    expect(server.requestCount(ASSET_PATH)).toBe(2)
  })

  // github.com redirects an asset to its storage, which is where the 500 comes from.
  it('retries a transient error behind a redirect', async () => {
    server = await startServer(1, 500)

    const result = await downloadWithInstallerRetry(`${server.origin}${REDIRECT_PATH}`, tmpdir)

    expect(result.stdout).toBe(ASSET_BODY)
    expect(server.requestCount(REDIRECT_PATH)).toBe(2)
    expect(server.requestCount(ASSET_PATH)).toBe(2)
  })

  // The caller already holds the start of the body, which a second attempt would repeat.
  it('does not retry a connection that drops once the body started', async () => {
    server = await startServer(0, 500)

    await expect(
      downloadWithInstallerRetry(`${server.origin}${DROP_PATH}`, tmpdir),
    ).rejects.toMatchObject({ code: PARTIAL_TRANSFER_EXIT })
    expect(server.requestCount(DROP_PATH)).toBe(1)
  })

  it('writes the asset to the file the progress-bar download names', async () => {
    server = await startServer(1, 503)
    const asset = path.join(tmpdir, 'asset')

    await downloadWithInstallerRetry(`${server.origin}${ASSET_PATH}`, tmpdir, {
      curlArgs: ['--progress-bar', '-o', asset],
    })

    expect(await fs.readFile(asset, 'utf8')).toBe(ASSET_BODY)
  })

  it('fails with the HTTP error once every retry answered a transient error', async () => {
    const retries = 1
    server = await startServer(Number.POSITIVE_INFINITY, 503)

    await expect(
      downloadWithInstallerRetry(`${server.origin}${ASSET_PATH}`, tmpdir, { retries }),
    ).rejects.toMatchObject({ code: HTTP_ERROR_EXIT })
    expect(server.requestCount(ASSET_PATH)).toBe(retries + 1)
    expect(await leftoverFiles()).toEqual([])
  })

  it('retries a refused connection, then fails with its exit code', async () => {
    server = await startServer(0, 500)
    const refused = server.origin
    await server.close()
    server = undefined

    const failure = downloadWithInstallerRetry(`${refused}${ASSET_PATH}`, tmpdir, { retries: 1 })

    await expect(failure).rejects.toMatchObject({ code: CONNECTION_REFUSED_EXIT })
    await expect(failure).rejects.toMatchObject({
      stderr: expect.stringContaining('retrying in 1s'),
    })
  })

  // An https download through a proxy starts with CONNECT, whose 200 is not the asset's answer;
  // --proxytunnel makes curl tunnel this http one the same way.
  it('retries a proxy tunnel that drops after the proxy accepted it', async () => {
    server = await startServer(0, 500)
    proxy = await startTunnelProxy('HTTP/1.1 200 Connection established')

    await expect(
      downloadWithInstallerRetry(`${server.origin}${ASSET_PATH}`, tmpdir, {
        retries: 1,
        curlArgs: ['--proxytunnel', '--proxy', proxy.url],
      }),
    ).rejects.toMatchObject({ code: expect.any(Number) })
    expect(proxy.connectCount()).toBe(2)
  })

  // curl 8.14 exits 22 for the refusal under --fail; the test pins that it is not retried.
  it('does not retry a proxy that refuses the tunnel', async () => {
    server = await startServer(0, 500)
    proxy = await startTunnelProxy('HTTP/1.1 407 Proxy Authentication Required')

    await expect(
      downloadWithInstallerRetry(`${server.origin}${ASSET_PATH}`, tmpdir, {
        curlArgs: ['--proxytunnel', '--proxy', proxy.url],
      }),
    ).rejects.toMatchObject({ code: expect.any(Number) })
    expect(proxy.connectCount()).toBe(1)
  })

  it('does not retry a permanent 404', async () => {
    server = await startServer(Number.POSITIVE_INFINITY, 404)

    await expect(
      downloadWithInstallerRetry(`${server.origin}${ASSET_PATH}`, tmpdir),
    ).rejects.toMatchObject({ code: HTTP_ERROR_EXIT })
    expect(server.requestCount(ASSET_PATH)).toBe(1)
    expect(await leftoverFiles()).toEqual([])
  })

  // Once --retry is set, macOS 27.3's curl exits 0 for a failure it does not retry, such as a 404
  // under --fail, which let a 404 pass as an empty download until the installer retried in its
  // own loop.
  it('fails on a 404 with a curl that hides HTTP errors under --retry', async () => {
    server = await startServer(Number.POSITIVE_INFINITY, 404)
    const shim = path.join(tmpdir, 'shim')
    await fs.mkdir(shim)
    await writeCurlHidingErrorsUnderRetry(shim)

    await expect(
      downloadWithInstallerRetry(`${server.origin}${ASSET_PATH}`, tmpdir, { pathPrefix: shim }),
    ).rejects.toMatchObject({ code: HTTP_ERROR_EXIT })
  })
})
