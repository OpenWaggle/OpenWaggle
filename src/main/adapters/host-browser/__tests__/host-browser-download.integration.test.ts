import { readFileSync } from 'node:fs'
import fs from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import path from 'node:path'
import * as NodeServices from '@effect/platform-node/NodeServices'
import { Effect } from 'effect'
import JSZip from 'jszip'
import { afterEach, describe, expect, it } from 'vitest'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { playwrightCoreCliPath } from '../../platform/playwright-core-cli'
import { HostBrowserInstallFailedError } from '../host-browser-errors'
import { INSTALLATION_COMPLETE_MARKER, makeHostBrowserInstall } from '../host-browser-install'
import { hostBrowserInstallerEnvironment } from '../host-browser-environment'
import { makePlaywrightBrowserInstaller } from '../playwright-browser-installer'

/** Every playwright-core install retries a failed download this many times before it gives up. */
const PLAYWRIGHT_DOWNLOAD_ATTEMPTS = 5
const INSTALL_TIMEOUT_MS = 120_000

/** The Chrome Headless Shell version this playwright-core release pins. */
function pinnedBrowserVersion() {
  const manifest: unknown = JSON.parse(
    readFileSync(path.join(path.dirname(playwrightCoreCliPath()), 'browsers.json'), 'utf8'),
  )
  const browsers =
    typeof manifest === 'object' && manifest !== null && 'browsers' in manifest
      ? manifest.browsers
      : []
  const shell = Array.isArray(browsers)
    ? browsers.find(
        (browser: unknown) =>
          typeof browser === 'object' &&
          browser !== null &&
          'name' in browser &&
          browser.name === 'chromium-headless-shell',
      )
    : undefined
  const version: unknown =
    typeof shell === 'object' && shell !== null && 'browserVersion' in shell
      ? shell.browserVersion
      : undefined
  if (typeof version !== 'string') throw new Error('browsers.json names no headless shell')
  return version
}

/**
 * One archive for every file Playwright downloads: the headless shell's folder, and the FFmpeg and
 * Windows dependency tools it installs beside it, each named the way Playwright looks for it.
 */
async function browserArchive() {
  const zip = new JSZip()
  // playwright-core's folder for each platform's build (`EXECUTABLE_PATHS` in its registry).
  for (const folder of ['linux64', 'linux-arm64', 'mac-x64', 'mac-arm64']) {
    zip.file(`chrome-headless-shell-${folder}/chrome-headless-shell`, '#!/bin/sh\necho fake\n', {
      unixPermissions: 0o755,
    })
  }
  zip.file('chrome-headless-shell-win64/chrome-headless-shell.exe', 'echo fake', {
    unixPermissions: 0o755,
  })
  for (const tool of ['ffmpeg-mac', 'ffmpeg-linux', 'ffmpeg-win64.exe', 'PrintDeps.exe']) {
    zip.file(tool, 'tool', { unixPermissions: 0o755 })
  }
  return zip.generateAsync({ type: 'nodebuffer', platform: 'UNIX' })
}

/** The folder of this platform's build in playwright-core's registry (`EXECUTABLE_PATHS`). */
const PLATFORM_FOLDERS: Readonly<Record<string, string>> = {
  'linux-x64': 'chrome-headless-shell-linux64',
  'linux-arm64': 'chrome-headless-shell-linux-arm64',
  'darwin-x64': 'chrome-headless-shell-mac-x64',
  'darwin-arm64': 'chrome-headless-shell-mac-arm64',
  'win32-x64': 'chrome-headless-shell-win64',
  'win32-arm64': 'chrome-headless-shell-win64',
}

type Mode = 'healthy' | 'server-error' | 'truncated'

async function fakeDownloadServer(archive: Buffer) {
  const requests: string[] = []
  let mode: Mode = 'healthy'
  const server = createServer((request, response) => {
    requests.push(request.url ?? '')
    if (mode === 'server-error') {
      response.writeHead(500).end('unavailable')
      return
    }
    if (mode === 'truncated') {
      // A connection that drops half way: fewer bytes than the length it announced.
      response.writeHead(200, { 'content-length': String(archive.byteLength) })
      response.write(archive.subarray(0, archive.byteLength / 2))
      response.destroy()
      return
    }
    response.writeHead(200, { 'content-length': String(archive.byteLength) })
    response.end(archive)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('no port')
  return {
    server,
    url: `http://127.0.0.1:${String(address.port)}`,
    requests,
    setMode: (next: Mode) => {
      mode = next
    },
  }
}

let server: Server | null = null
afterEach(async () => {
  const current = server
  server = null
  if (current) await new Promise((resolve) => current.close(resolve))
})

async function hostBrowserInstall(mirror: string) {
  const root = await temporaryTestDirectory('host-browser-download-')
  const browsersPath = path.join(root, 'browsers')
  const stagingPath = path.join(root, 'downloads')
  const program = Effect.gen(function* () {
    const installer = yield* makePlaywrightBrowserInstaller({
      // The test runtime runs playwright-core's command line itself, as Electron or Node would.
      runtime: { executable: () => process.execPath, environment: (environment) => environment },
      cliPath: playwrightCoreCliPath(),
      browsersPath,
      stagingPath,
      environment: { ...hostBrowserInstallerEnvironment(), PLAYWRIGHT_DOWNLOAD_HOST: mirror },
    })
    return yield* makeHostBrowserInstall({ installer, stagingPath, waitMs: INSTALL_TIMEOUT_MS })
  })
  return { browsersPath, stagingPath, program }
}

describe('the Host browser download through playwright-core', () => {
  it(
    'downloads the pinned headless shell from the mirror into the Host folder, once',
    async () => {
      const fake = await fakeDownloadServer(await browserArchive())
      server = fake.server
      const { browsersPath, stagingPath, program } = await hostBrowserInstall(fake.url)

      const [first, second] = await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const install = yield* program
            return [
              yield* install.executable(() => undefined),
              yield* install.executable(() => undefined),
            ] as const
          }),
        ).pipe(Effect.provide(NodeServices.layer)),
      )

      const version = pinnedBrowserVersion()
      const browserRequests = fake.requests.filter((url) => url.includes('chrome-headless-shell'))
      expect(browserRequests).toHaveLength(1)
      expect(browserRequests[0]).toContain(`/builds/cft/${version}/`)
      expect(first.title).toContain(`Chrome Headless Shell ${version}`)
      expect(first.executablePath.startsWith(browsersPath)).toBe(true)
      // The archive holds every platform's folder; the Host must take this platform's.
      expect(path.basename(path.dirname(first.executablePath))).toBe(
        PLATFORM_FOLDERS[`${process.platform}-${process.arch}`],
      )
      expect(second).toEqual(first)
      await expect(fs.readFile(first.executablePath, 'utf8')).resolves.toContain('echo fake')
      await expect(
        fs.stat(
          path.join(path.dirname(path.dirname(first.executablePath)), INSTALLATION_COMPLETE_MARKER),
        ),
      ).resolves.toBeTruthy()
      await expect(fs.stat(stagingPath)).rejects.toThrow()
    },
    INSTALL_TIMEOUT_MS,
  )

  it.each(['server-error', 'truncated'] as const)(
    'leaves nothing of a %s download and downloads it cleanly on the next action',
    async (failure) => {
      const fake = await fakeDownloadServer(await browserArchive())
      server = fake.server
      fake.setMode(failure)
      const { browsersPath, stagingPath, program } = await hostBrowserInstall(fake.url)

      const { failed, leftover, retried } = await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const install = yield* program
            const error = yield* Effect.flip(install.executable(() => undefined))
            const browsers = yield* Effect.promise(() => fs.readdir(browsersPath).catch(() => []))
            fake.setMode('healthy')
            return {
              failed: error,
              leftover: browsers.filter((entry) => entry.startsWith('chromium')),
              retried: yield* install.executable(() => undefined),
            }
          }),
        ).pipe(Effect.provide(NodeServices.layer)),
      )

      expect(failed).toBeInstanceOf(HostBrowserInstallFailedError)
      expect(failed.message).toContain('The next browser action downloads it again.')
      expect(leftover).toEqual([])
      expect(fake.requests.filter((url) => url.includes('chrome-headless-shell')).length).toBe(
        PLAYWRIGHT_DOWNLOAD_ATTEMPTS + 1,
      )
      await expect(fs.readFile(retried.executablePath, 'utf8')).resolves.toContain('echo fake')
      await expect(fs.stat(stagingPath)).rejects.toThrow()
    },
    INSTALL_TIMEOUT_MS,
  )
})
