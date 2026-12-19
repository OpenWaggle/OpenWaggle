import fs from 'node:fs/promises'
import path from 'node:path'
import * as NodeServices from '@effect/platform-node/NodeServices'
import { Deferred, Effect, Fiber, Option } from 'effect'
import type * as FileSystem from 'effect/FileSystem'
import type * as Path from 'effect/Path'
import type * as Scope from 'effect/Scope'
import { describe, expect, it } from 'vitest'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { HostBrowserDownloadingError, HostBrowserInstallFailedError } from '../host-browser-errors'
import { INSTALLATION_COMPLETE_MARKER, makeHostBrowserInstall } from '../host-browser-install'
import {
  PlaywrightBrowserInstallerError,
  type PlaywrightBrowserInstallerShape,
  type PlaywrightDownloadProgress,
} from '../playwright-browser-installer'

const TITLE = 'Chrome Headless Shell 159.0.8154.6 (playwright chromium-headless-shell v1255)'
const EXECUTABLE_FOLDER = 'chrome-headless-shell-test'
const EXECUTABLE =
  process.platform === 'win32' ? 'chrome-headless-shell.exe' : 'chrome-headless-shell'

async function writeBrowser(directory: string, options: { readonly complete: boolean }) {
  await fs.mkdir(path.join(directory, EXECUTABLE_FOLDER), { recursive: true })
  await fs.writeFile(path.join(directory, EXECUTABLE_FOLDER, EXECUTABLE), 'browser')
  if (options.complete) await fs.writeFile(path.join(directory, INSTALLATION_COMPLETE_MARKER), '')
}

interface FakeInstallerOptions {
  readonly directory: string
  /** The folder Playwright's plan names; null where it has no build for this system. */
  readonly executableFolder?: string | null
  /** Each download in turn: what it does. */
  readonly downloads: readonly (
    | 'succeeds'
    | 'fails'
    | 'fails-missing-libraries'
    | {
        readonly holdUntil: Deferred.Deferred<void>
        readonly progress: PlaywrightDownloadProgress
        /** Done once the download has reported its progress. */
        readonly progressReported: Deferred.Deferred<void>
      }
  )[]
}

function fakeInstaller(options: FakeInstallerOptions) {
  let downloads = 0
  const installer: PlaywrightBrowserInstallerShape = {
    plan: Effect.succeed({
      title: TITLE,
      directory: options.directory,
      executableFolder:
        options.executableFolder === undefined ? EXECUTABLE_FOLDER : options.executableFolder,
    }),
    install: (onProgress) =>
      Effect.gen(function* () {
        const behaviour = options.downloads[downloads] ?? 'fails'
        downloads += 1
        if (behaviour === 'fails' || behaviour === 'fails-missing-libraries') {
          // A download that dies after unpacking part of the browser.
          yield* Effect.promise(() => writeBrowser(options.directory, { complete: false }))
          return yield* Effect.fail(
            new PlaywrightBrowserInstallerError('Download failed: server returned code 500', {
              output:
                behaviour === 'fails' ? 'code 500' : 'Host system is missing dependencies to run',
            }),
          )
        }
        if (behaviour !== 'succeeds') {
          onProgress(behaviour.progress)
          yield* Deferred.succeed(behaviour.progressReported, undefined)
          yield* Deferred.await(behaviour.holdUntil)
        }
        yield* Effect.promise(() => writeBrowser(options.directory, { complete: true }))
      }),
  }
  return { installer, downloads: () => downloads }
}

/** How many 20 ms waits a call may make for a released download to finish. */
const FINISH_ATTEMPTS = 250

async function folders() {
  const root = await temporaryTestDirectory('host-browser-install-')
  return {
    directory: path.join(root, 'browsers', 'chromium_headless_shell-1255'),
    stagingPath: path.join(root, 'downloads'),
  }
}

function run<A, E>(effect: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path | Scope.Scope>) {
  return Effect.runPromise(Effect.scoped(effect).pipe(Effect.provide(NodeServices.layer)))
}

describe('the Host browser download', () => {
  it('fails before downloading where Playwright has no build for this system', async () => {
    const { directory, stagingPath } = await folders()
    const fake = fakeInstaller({ directory, executableFolder: null, downloads: ['succeeds'] })

    const error = await run(
      Effect.gen(function* () {
        const install = yield* makeHostBrowserInstall({ installer: fake.installer, stagingPath })
        return yield* Effect.flip(install.executable(() => undefined))
      }),
    )

    // Review 1 of #663's fixes: the download ran in full, fetched no browser and then failed.
    expect(fake.downloads()).toBe(0)
    expect(error).toBeInstanceOf(HostBrowserInstallFailedError)
    expect(error.message).toContain('publishes no Chrome Headless Shell build for this system')
    expect(error.message).not.toContain('downloads it again')
  })

  it('downloads once for callers that ask together, then answers from disk', async () => {
    const { directory, stagingPath } = await folders()
    const fake = fakeInstaller({ directory, downloads: ['succeeds'] })
    const notices: string[] = []

    const [first, second, third] = await run(
      Effect.gen(function* () {
        const install = yield* makeHostBrowserInstall({ installer: fake.installer, stagingPath })
        const together = yield* Effect.all(
          [
            install.executable((notice) => notices.push(notice)),
            install.executable(() => undefined),
          ],
          { concurrency: 'unbounded' },
        )
        return [...together, yield* install.executable(() => undefined)]
      }),
    )

    expect(fake.downloads()).toBe(1)
    expect(first).toEqual({
      executablePath: path.join(directory, EXECUTABLE_FOLDER, EXECUTABLE),
      title: TITLE,
    })
    expect(second).toEqual(first)
    expect(third).toEqual(first)
    expect(notices).toEqual([
      `The Session Host is downloading ${TITLE} for its headless browser, which it does once. Browser actions start when it finishes.`,
    ])
    await expect(fs.stat(stagingPath)).rejects.toThrow()
  })

  it('uses a browser a finished download left and never downloads it again', async () => {
    const { directory, stagingPath } = await folders()
    await writeBrowser(directory, { complete: true })
    const fake = fakeInstaller({ directory, downloads: [] })

    const installed = await run(
      Effect.gen(function* () {
        const install = yield* makeHostBrowserInstall({ installer: fake.installer, stagingPath })
        return yield* install.installed
      }),
    )

    expect(Option.getOrNull(installed)?.executablePath).toBe(
      path.join(directory, EXECUTABLE_FOLDER, EXECUTABLE),
    )
    expect(fake.downloads()).toBe(0)
  })

  // A Host that stopped mid-download leaves a folder without Playwright's completion marker.
  it('never uses a half-written browser folder and downloads it again from the start', async () => {
    const { directory, stagingPath } = await folders()
    await writeBrowser(directory, { complete: false })
    await fs.mkdir(stagingPath, { recursive: true })
    await fs.writeFile(path.join(stagingPath, 'playwright-download.zip'), 'partial')
    const fake = fakeInstaller({ directory, downloads: ['succeeds'] })

    const result = await run(
      Effect.gen(function* () {
        const install = yield* makeHostBrowserInstall({ installer: fake.installer, stagingPath })
        const before = yield* install.installed
        const executable = yield* install.executable(() => undefined)
        return { before, executable }
      }),
    )

    expect(Option.isNone(result.before)).toBe(true)
    expect(fake.downloads()).toBe(1)
    await expect(fs.stat(path.join(directory, INSTALLATION_COMPLETE_MARKER))).resolves.toBeTruthy()
    await expect(fs.stat(stagingPath)).rejects.toThrow()
  })

  it.each([
    ['fails', /server returned code 500\. The next browser action downloads it again\.$/u],
    ['fails-missing-libraries', /run `openwaggle browser setup` on it once/u],
  ] as const)(
    'removes a download that %s and starts a clean one on the next action',
    async (failure, message) => {
      const { directory, stagingPath } = await folders()
      const fake = fakeInstaller({ directory, downloads: [failure, 'succeeds'] })

      const { failed, retried, leftover } = await run(
        Effect.gen(function* () {
          const install = yield* makeHostBrowserInstall({ installer: fake.installer, stagingPath })
          const failedError = yield* Effect.flip(install.executable(() => undefined))
          const left = yield* Effect.promise(() =>
            fs.readdir(directory).catch(() => 'removed' as const),
          )
          return {
            failed: failedError,
            leftover: left,
            retried: yield* install.executable(() => undefined),
          }
        }),
      )

      expect(failed).toBeInstanceOf(HostBrowserInstallFailedError)
      expect(failed.message).toMatch(message)
      expect(leftover).toBe('removed')
      expect(retried.executablePath).toBe(path.join(directory, EXECUTABLE_FOLDER, EXECUTABLE))
      expect(fake.downloads()).toBe(2)
    },
  )

  it('answers that the download is still running, with its progress, and finishes it anyway', async () => {
    const { directory, stagingPath } = await folders()
    const holdUntil = Deferred.makeUnsafe<void>()
    const progressReported = Deferred.makeUnsafe<void>()
    const fake = fakeInstaller({
      directory,
      downloads: [{ holdUntil, progressReported, progress: { percent: 40, totalMiB: 110.3 } }],
    })

    const { waiting, finished } = await run(
      Effect.gen(function* () {
        const install = yield* makeHostBrowserInstall({
          installer: fake.installer,
          stagingPath,
          waitMs: 20,
        })
        // The first call starts the download, and may give up before it reports any progress on
        // a loaded machine; the call after the download reported it answers with it.
        yield* Effect.flip(install.executable(() => undefined))
        yield* Deferred.await(progressReported)
        const waitingError = yield* Effect.flip(install.executable(() => undefined))
        yield* Deferred.succeed(holdUntil, undefined)
        // The released download still writes the browser and settles; each call waits 20 ms for
        // it, which a loaded machine can outlast, so the call is asked again until it finishes.
        const finished = yield* install
          .executable(() => undefined)
          .pipe(
            Effect.retry({
              while: (error) => error instanceof HostBrowserDownloadingError,
              times: FINISH_ATTEMPTS,
            }),
          )
        return { waiting: waitingError, finished }
      }),
    )

    expect(waiting).toBeInstanceOf(HostBrowserDownloadingError)
    expect(waiting.message).toBe(
      `The Session Host is still downloading ${TITLE} for its headless browser (40% of 110.3 MiB). Try the browser action again in a minute.`,
    )
    expect(finished.title).toBe(TITLE)
    expect(fake.downloads()).toBe(1)
  })

  it('stops a download that outlasts its limit, and the next action starts another', async () => {
    const { directory, stagingPath } = await folders()
    // Downloads that never finish, so each one meets the limit however fast the machine is.
    const stalled = () => ({
      holdUntil: Deferred.makeUnsafe<void>(),
      progressReported: Deferred.makeUnsafe<void>(),
      progress: { percent: 10, totalMiB: 110.3 },
    })
    const fake = fakeInstaller({ directory, downloads: [stalled(), stalled()] })

    const [first, second] = await run(
      Effect.gen(function* () {
        const install = yield* makeHostBrowserInstall({
          installer: fake.installer,
          stagingPath,
          downloadTimeoutMs: 50,
          waitMs: 60_000,
        })
        return [
          yield* Effect.flip(install.executable(() => undefined)),
          yield* Effect.flip(install.executable(() => undefined)),
        ] as const
      }),
    )

    for (const failed of [first, second]) {
      expect(failed).toBeInstanceOf(HostBrowserInstallFailedError)
      expect(failed.message).toContain('it did not finish within')
    }
    expect(fake.downloads()).toBe(2)
    await expect(fs.stat(stagingPath)).rejects.toThrow()
  })

  it('keeps downloading when the action that started it is cancelled', async () => {
    const { directory, stagingPath } = await folders()
    const holdUntil = Deferred.makeUnsafe<void>()
    const progressReported = Deferred.makeUnsafe<void>()
    const fake = fakeInstaller({
      directory,
      downloads: [{ holdUntil, progressReported, progress: { percent: 10, totalMiB: 110.3 } }],
    })

    const finished = await run(
      Effect.gen(function* () {
        const install = yield* makeHostBrowserInstall({
          installer: fake.installer,
          stagingPath,
          waitMs: 60_000,
        })
        // The Run's tool call, cancelled while it waits for the download it started.
        const action = yield* Effect.forkChild(install.executable(() => undefined))
        yield* Deferred.await(progressReported)
        yield* Fiber.interrupt(action)
        yield* Deferred.succeed(holdUntil, undefined)
        return yield* install.executable(() => undefined)
      }),
    )

    expect(finished.executablePath).toBe(path.join(directory, EXECUTABLE_FOLDER, EXECUTABLE))
    expect(fake.downloads()).toBe(1)
  })
})
