import fs from 'node:fs/promises'
import path from 'node:path'
import * as NodeServices from '@effect/platform-node/NodeServices'
import { Deferred, Effect } from 'effect'
import type * as FileSystem from 'effect/FileSystem'
import type * as Path from 'effect/Path'
import type * as Scope from 'effect/Scope'
import { describe, expect, it } from 'vitest'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { INSTALLATION_COMPLETE_MARKER, makeHostBrowserInstall } from '../host-browser-install'
import {
  PlaywrightBrowserInstallerError,
  type PlaywrightBrowserInstallerShape,
} from '../playwright-browser-installer'

const TITLE = 'Chrome Headless Shell 159.0.8154.6 (playwright chromium-headless-shell v1255)'
const EXECUTABLE_FOLDER = 'chrome-headless-shell-test'
const EXECUTABLE =
  process.platform === 'win32' ? 'chrome-headless-shell.exe' : 'chrome-headless-shell'
const POLL_MS = 20
const POLL_ATTEMPTS = 250

async function folders() {
  const root = await temporaryTestDirectory('host-browser-begin-')
  return {
    directory: path.join(root, 'browsers', 'chromium_headless_shell-1255'),
    stagingPath: path.join(root, 'downloads'),
  }
}

async function writeBrowser(directory: string) {
  await fs.mkdir(path.join(directory, EXECUTABLE_FOLDER), { recursive: true })
  await fs.writeFile(path.join(directory, EXECUTABLE_FOLDER, EXECUTABLE), 'browser')
  await fs.writeFile(path.join(directory, INSTALLATION_COMPLETE_MARKER), '')
}

/** An installer whose downloads each wait for `release`, then succeed or fail. */
function fakeInstaller(directory: string, outcomes: readonly ('succeeds' | 'fails')[]) {
  let downloads = 0
  const release = Deferred.makeUnsafe<void>()
  const installer: PlaywrightBrowserInstallerShape = {
    plan: Effect.succeed({ title: TITLE, directory, executableFolder: EXECUTABLE_FOLDER }),
    install: (onProgress) =>
      Effect.gen(function* () {
        const outcome = outcomes[downloads] ?? 'fails'
        downloads += 1
        onProgress({ percent: 40, totalMiB: 90 })
        yield* Deferred.await(release)
        if (outcome === 'fails') {
          return yield* Effect.fail(
            new PlaywrightBrowserInstallerError('Download failed: 500', { output: 'code 500' }),
          )
        }
        yield* Effect.promise(() => writeBrowser(directory))
      }),
  }
  return { installer, release, downloads: () => downloads }
}

function run<A, E>(effect: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path | Scope.Scope>) {
  return Effect.runPromise(Effect.scoped(effect).pipe(Effect.provide(NodeServices.layer)))
}

describe('beginning the Host browser download without waiting for it', () => {
  it('answers ready for an installed browser and downloads nothing', async () => {
    const { directory, stagingPath } = await folders()
    await writeBrowser(directory)
    const fake = fakeInstaller(directory, [])

    const began = await run(
      Effect.gen(function* () {
        const install = yield* makeHostBrowserInstall({ installer: fake.installer, stagingPath })
        return yield* install.begin
      }),
    )

    expect(began.kind).toBe('ready')
    expect(fake.downloads()).toBe(0)
  })

  it('starts the download and answers installing at once, then ready when it ends', async () => {
    const { directory, stagingPath } = await folders()
    const fake = fakeInstaller(directory, ['succeeds'])

    const { first, second, last } = await run(
      Effect.gen(function* () {
        const install = yield* makeHostBrowserInstall({ installer: fake.installer, stagingPath })
        const firstBegin = yield* install.begin
        const secondBegin = yield* install.begin
        yield* Deferred.succeed(fake.release, undefined)
        let lastBegin = yield* install.begin
        for (let attempt = 0; attempt < POLL_ATTEMPTS && lastBegin.kind !== 'ready'; attempt += 1) {
          yield* Effect.sleep(POLL_MS)
          lastBegin = yield* install.begin
        }
        return { first: firstBegin, second: secondBegin, last: lastBegin }
      }),
    )

    expect(first.kind).toBe('installing')
    expect(second.kind).toBe('installing')
    expect(fake.downloads()).toBe(1)
    expect(last.kind).toBe('ready')
  })

  it('reports a failed download once, and the next call starts it again', async () => {
    const { directory, stagingPath } = await folders()
    const fake = fakeInstaller(directory, ['fails', 'succeeds'])

    const { failed, restarted } = await run(
      Effect.gen(function* () {
        const install = yield* makeHostBrowserInstall({ installer: fake.installer, stagingPath })
        yield* install.begin
        yield* Deferred.succeed(fake.release, undefined)
        let report = yield* install.begin
        for (let attempt = 0; attempt < POLL_ATTEMPTS && report.kind !== 'failed'; attempt += 1) {
          yield* Effect.sleep(POLL_MS)
          report = yield* install.begin
        }
        const next = yield* install.begin
        yield* Effect.sleep(POLL_MS)
        return { failed: report, restarted: next }
      }),
    )

    expect(failed.kind).toBe('failed')
    expect(failed.kind === 'failed' ? failed.reason : '').toContain('Download failed: 500')
    expect(restarted.kind).not.toBe('failed')
    expect(fake.downloads()).toBe(2)
  })

  it('answers failed where Playwright has no build for this system', async () => {
    const { directory, stagingPath } = await folders()
    const installer: PlaywrightBrowserInstallerShape = {
      plan: Effect.succeed({ title: TITLE, directory, executableFolder: null }),
      install: () => Effect.void,
    }

    const began = await run(
      Effect.gen(function* () {
        const install = yield* makeHostBrowserInstall({ installer, stagingPath })
        return yield* install.begin
      }),
    )

    expect(began.kind).toBe('failed')
    expect(began.kind === 'failed' ? began.reason : '').toContain('no Chrome Headless Shell build')
  })

  it('clears a stale failure reason once a later download starts and succeeds', async () => {
    const { directory, stagingPath } = await folders()
    const fake = fakeInstaller(directory, ['fails', 'succeeds', 'succeeds'])

    const afterRemoval = await run(
      Effect.gen(function* () {
        const install = yield* makeHostBrowserInstall({ installer: fake.installer, stagingPath })
        yield* Deferred.succeed(fake.release, undefined)
        // First download fails through executable(), leaving failure.reason set without begin() reading it.
        yield* install.executable(() => undefined).pipe(Effect.ignore)
        // Second download succeeds through executable(), clearing failure.reason.
        yield* install.executable(() => undefined)
        // If the browser is later removed from disk, begin() restarts instead of reporting the stale error.
        yield* Effect.promise(() => fs.rm(directory, { recursive: true, force: true }))
        const restarted = yield* install.begin
        yield* Effect.sleep(POLL_MS)
        return restarted
      }),
    )

    expect(afterRemoval.kind).toBe('installing')
    expect(fake.downloads()).toBe(3)
  })
})
