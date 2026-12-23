import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { FlakyServer, TunnelProxy } from './installer-download-retry-support'
import {
  ASSET_BODY,
  ASSET_PATH,
  REDIRECT_PATH,
  MISSING_REDIRECT_PATH,
  DROP_ONCE_PATH,
  DROP_PATH,
  HTTP_ERROR_EXIT,
  CONNECTION_REFUSED_EXIT,
  PARTIAL_TRANSFER_EXIT,
  startServer,
  startTunnelProxy,
  downloadWithInstallerRetry,
  writeCurlHidingErrorsUnderRetry,
} from './installer-download-retry-support'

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

  // A caller reading stdout already holds the start of the body, which a second attempt would repeat.
  it('does not retry a stdout download that drops once the body started', async () => {
    server = await startServer(0, 500)

    await expect(
      downloadWithInstallerRetry(`${server.origin}${DROP_PATH}`, tmpdir),
    ).rejects.toMatchObject({ code: PARTIAL_TRANSFER_EXIT })
    expect(server.requestCount(DROP_PATH)).toBe(1)
  })

  // A new attempt starts the file over, so the DMG download survives a dropped connection.
  it.each([
    ['-o', (asset: string) => ['--progress-bar', '-o', asset]],
    ['-oFILE', (asset: string) => [`-o${asset}`]],
    ['--output', (asset: string) => ['--output', asset]],
  ])('retries a %s file download that drops once the body started', async (_form, curlArgs) => {
    server = await startServer(0, 500)
    const asset = path.join(tmpdir, 'asset')

    await downloadWithInstallerRetry(`${server.origin}${DROP_ONCE_PATH}`, tmpdir, {
      curlArgs: curlArgs(asset),
    })

    expect(await fs.readFile(asset, 'utf8')).toBe(ASSET_BODY)
    expect(server.requestCount(DROP_ONCE_PATH)).toBe(2)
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

  it('does not retry a redirect that ends in a permanent 404', async () => {
    server = await startServer(0, 500)

    await expect(
      downloadWithInstallerRetry(`${server.origin}${MISSING_REDIRECT_PATH}`, tmpdir),
    ).rejects.toMatchObject({ code: HTTP_ERROR_EXIT })
    expect(server.requestCount(MISSING_REDIRECT_PATH)).toBe(1)
  })

  it('doubles the wait between retries', async () => {
    server = await startServer(Number.POSITIVE_INFINITY, 500)
    const sleeps = path.join(tmpdir, 'sleeps')

    await expect(
      downloadWithInstallerRetry(`${server.origin}${ASSET_PATH}`, tmpdir, {
        retries: 3,
        before: `sleep() { printf '%s\\n' "$1" >> '${sleeps}'; }`,
      }),
    ).rejects.toMatchObject({ code: HTTP_ERROR_EXIT })
    expect(server.requestCount(ASSET_PATH)).toBe(4)
    expect(await fs.readFile(sleeps, 'utf8')).toBe('1\n2\n4\n')
  })

  it.each([
    ['TERM', 143],
    ['INT', 130],
  ])('removes its header file and exits on %s during a retry', async (signal, code) => {
    server = await startServer(Number.POSITIVE_INFINITY, 500)

    await expect(
      downloadWithInstallerRetry(`${server.origin}${ASSET_PATH}`, tmpdir, {
        before: `sleep() { kill -${signal} $$; }`,
      }),
    ).rejects.toMatchObject({ code })
    expect(await leftoverFiles()).toEqual([])
  })

  it("gives the caller's traps back once it returns, quotes included", async () => {
    server = await startServer(0, 500)

    const result = await downloadWithInstallerRetry(`${server.origin}${ASSET_PATH}`, tmpdir, {
      before: `trap 'echo caller' INT; trap "echo it's" TERM`,
      after: 'trap -p INT >&2; trap -p TERM >&2',
    })

    expect(result.stderr).toBe("trap -- 'echo caller' SIGINT\ntrap -- 'echo it'\\''s' SIGTERM\n")
  })

  it('leaves no trap behind for a caller that had none', async () => {
    server = await startServer(0, 500)

    const result = await downloadWithInstallerRetry(`${server.origin}${ASSET_PATH}`, tmpdir, {
      after: 'trap -p INT >&2; trap -p TERM >&2',
    })

    expect(result.stderr).toBe('')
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
