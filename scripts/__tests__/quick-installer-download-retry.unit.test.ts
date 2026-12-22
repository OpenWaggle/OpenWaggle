import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { scriptEnv } from '../support/env'
import { execFailure } from '../test-support/exec-failure'

const execFileAsync = promisify(execFile)
const RESOLUTION_START = '# BEGIN TESTABLE RELEASE RESOLUTION'
const RESOLUTION_END = '# END TESTABLE RELEASE RESOLUTION'
const ASSET_BODY = 'openwaggle-dmg-bytes'
const CURL_HTTP_ERROR_EXIT_CODE = 22

function releaseResolution(source: string) {
  const start = source.indexOf(RESOLUTION_START)
  const end = source.indexOf(RESOLUTION_END)
  if (start < 0 || end <= start) throw new Error('Installer release resolution was not found.')
  return source.slice(start + RESOLUTION_START.length, end)
}

interface FlakyServer {
  readonly url: string
  readonly requestCount: () => number
  readonly close: () => Promise<void>
}

interface ServerOptions {
  readonly failures: number
  readonly failureStatus?: number
  readonly dropConnectionOnFailure?: boolean
  readonly redirectFirstTo?: string
}

async function startServer(options: ServerOptions) {
  let requests = 0
  const server = http.createServer((request, response) => {
    if (options.redirectFirstTo !== undefined && request.url !== options.redirectFirstTo) {
      response.writeHead(302, { location: options.redirectFirstTo })
      response.end()
      return
    }
    requests += 1
    if (requests <= options.failures) {
      if (options.dropConnectionOnFailure) {
        request.socket.destroy()
        return
      }
      response.writeHead(options.failureStatus ?? 500, { 'content-type': 'text/plain' })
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
    url: `http://127.0.0.1:${address.port}/openwaggle-arm64.dmg`,
    requestCount: () => requests,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}

interface RetryRunOptions {
  readonly curlArgs?: readonly string[]
  readonly preamble?: string
  readonly pathOverride?: string
}

async function runCurlWithRetry(tmpDirectory: string, url: string, options: RetryRunOptions = {}) {
  const source = await fs.readFile('scripts/install.sh', 'utf8')
  const curlArgs = options.curlArgs ?? ['-fsSL']
  const script = `set -euo pipefail
${releaseResolution(source)}
${options.preamble ?? ''}
curl_with_retry "$@"`
  return execFileAsync('bash', ['-c', script, 'installer-download-retry-test', ...curlArgs, url], {
    env: {
      PATH: options.pathOverride ?? scriptEnv().PATH ?? '',
      TMPDIR: tmpDirectory,
    },
  })
}

async function leftoverHeaderFiles(tmpDirectory: string) {
  const entries = await fs.readdir(tmpDirectory)
  return entries.filter((entry) => entry.startsWith('openwaggle-curl-headers.'))
}

describe('quick installer download retry', () => {
  let server: FlakyServer | undefined
  let tmpDirectory = ''

  beforeEach(async () => {
    tmpDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-curl-retry-'))
  })

  afterEach(async () => {
    await server?.close()
    server = undefined
    if (tmpDirectory) {
      await fs.rm(tmpDirectory, { recursive: true, force: true })
      tmpDirectory = ''
    }
  })

  it('retries a transient GitHub 500 instead of aborting the install', async () => {
    server = await startServer({ failures: 1, failureStatus: 500 })

    const result = await runCurlWithRetry(tmpDirectory, server.url)

    expect(result.stdout).toBe(ASSET_BODY)
    expect(server.requestCount()).toBe(2)
    await expect(leftoverHeaderFiles(tmpDirectory)).resolves.toEqual([])
  })

  it.each([408, 429, 502, 503])('retries transient HTTP %i responses', async (status) => {
    server = await startServer({ failures: 1, failureStatus: status })

    const result = await runCurlWithRetry(tmpDirectory, server.url, {
      preamble: 'CURL_RETRY_DELAY_SECONDS=0',
    })

    expect(result.stdout).toBe(ASSET_BODY)
    expect(server.requestCount()).toBe(2)
    await expect(leftoverHeaderFiles(tmpDirectory)).resolves.toEqual([])
  })

  it('retries a transient connection drop (curl network error) and succeeds', async () => {
    server = await startServer({ failures: 1, dropConnectionOnFailure: true })

    const result = await runCurlWithRetry(tmpDirectory, server.url, {
      preamble: 'CURL_RETRY_DELAY_SECONDS=0',
    })

    expect(result.stdout).toBe(ASSET_BODY)
    expect(server.requestCount()).toBe(2)
    await expect(leftoverHeaderFiles(tmpDirectory)).resolves.toEqual([])
  })

  // Regression guard for macOS /usr/bin/curl 8.14.1, where `curl --retry` exits 0 on HTTP 404.
  it('does not retry a permanent 404 and exits non-zero', async () => {
    server = await startServer({ failures: Number.POSITIVE_INFINITY, failureStatus: 404 })

    const result = await runCurlWithRetry(tmpDirectory, server.url).catch(execFailure)

    expect('code' in result ? result.code : 0).toBe(CURL_HTTP_ERROR_EXIT_CODE)
    expect(result.stderr).toContain('404')
    expect(server.requestCount()).toBe(1)
    await expect(leftoverHeaderFiles(tmpDirectory)).resolves.toEqual([])
  })

  it('does not retry a redirect that ends in a permanent 404', async () => {
    server = await startServer({
      failures: Number.POSITIVE_INFINITY,
      failureStatus: 404,
      redirectFirstTo: '/missing.dmg',
    })

    const result = await runCurlWithRetry(tmpDirectory, server.url).catch(execFailure)

    expect('code' in result ? result.code : 0).toBe(CURL_HTTP_ERROR_EXIT_CODE)
    expect(server.requestCount()).toBe(1)
    await expect(leftoverHeaderFiles(tmpDirectory)).resolves.toEqual([])
  })

  it('backs off exponentially and exits non-zero once retries are exhausted', async () => {
    server = await startServer({ failures: Number.POSITIVE_INFINITY, failureStatus: 500 })
    const sleepLog = path.join(tmpDirectory, 'sleeps')

    const result = await runCurlWithRetry(tmpDirectory, server.url, {
      preamble: `CURL_RETRY_ATTEMPTS=3
sleep() { printf '%s\\n' "$1" >> "${sleepLog}"; }`,
    }).catch(execFailure)

    expect('code' in result ? result.code : 0).toBe(CURL_HTTP_ERROR_EXIT_CODE)
    expect(server.requestCount()).toBe(4)
    await expect(fs.readFile(sleepLog, 'utf8')).resolves.toBe('1\n2\n4\n')
    await expect(leftoverHeaderFiles(tmpDirectory)).resolves.toEqual([])
  })

  it('downloads to an output file with -o after a transient 500', async () => {
    server = await startServer({ failures: 1, failureStatus: 500 })
    const outputFile = path.join(tmpDirectory, 'openwaggle-arm64.dmg')

    await runCurlWithRetry(tmpDirectory, server.url, {
      curlArgs: ['-fSL', '--progress-bar', '-o', outputFile],
      preamble: 'CURL_RETRY_DELAY_SECONDS=0',
    })

    await expect(fs.readFile(outputFile, 'utf8')).resolves.toBe(ASSET_BODY)
    expect(server.requestCount()).toBe(2)
    await expect(leftoverHeaderFiles(tmpDirectory)).resolves.toEqual([])
  })
})
