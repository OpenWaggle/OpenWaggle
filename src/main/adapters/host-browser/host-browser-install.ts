import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import { createLogger } from '../../logger'
import { beginHostBrowserInstall, type HostBrowserInstallBegin } from './host-browser-install-begin'
import {
  HostBrowserDownloadingError,
  HostBrowserInstallFailedError,
  hostBrowserDownloadNotice,
} from './host-browser-errors'
import type {
  PlaywrightBrowserInstallerError,
  PlaywrightBrowserInstallerShape,
  PlaywrightBrowserPlan,
  PlaywrightDownloadProgress,
} from './playwright-browser-installer'

const logger = createLogger('host-browser/install')

/** Playwright writes this file into a browser folder last, once everything is unpacked. */
export const INSTALLATION_COMPLETE_MARKER = 'INSTALLATION_COMPLETE'
const EXECUTABLE_NAME = 'chrome-headless-shell'
const WINDOWS_EXECUTABLE_NAME = 'chrome-headless-shell.exe'
/** How long a browser action waits for a download; a tool call should answer within a minute. */
export const HOST_BROWSER_DOWNLOAD_WAIT_MS = 40_000
/** A download that takes longer is stopped and fails; the next browser action starts again. */
const MS_PER_MINUTE = 60_000
const HOST_BROWSER_DOWNLOAD_TIMEOUT_MS = 15 * MS_PER_MINUTE

export interface HostBrowserExecutable {
  readonly executablePath: string
  readonly title: string
}

type InstallState =
  | { readonly kind: 'idle' }
  | {
      readonly kind: 'installing'
      readonly title: string
      readonly done: Deferred.Deferred<HostBrowserExecutable, HostBrowserInstallFailedError>
      progress: PlaywrightDownloadProgress | null
    }
  | { readonly kind: 'installed'; readonly executable: HostBrowserExecutable }

export interface HostBrowserInstallInput {
  readonly installer: PlaywrightBrowserInstallerShape
  /** The download's temporary folder, emptied before and after each download. */
  readonly stagingPath: string
  readonly waitMs?: number
  readonly downloadTimeoutMs?: number
}

export interface HostBrowserInstallShape {
  /**
   * The installed browser, or the download started in the Host without waiting for it: the
   * Visualization check (ADR 0111) answers its caller with the static checks meanwhile.
   */
  readonly begin: Effect.Effect<HostBrowserInstallBegin>
  /**
   * The installed browser, downloading it first when it is not there. A caller waits up to
   * `waitMs` for a download (calling `notify` once with what it waits for), then gets
   * `HostBrowserDownloadingError` while the download goes on in the Host.
   */
  readonly executable: (
    notify: (message: string) => void,
  ) => Effect.Effect<
    HostBrowserExecutable,
    HostBrowserDownloadingError | HostBrowserInstallFailedError
  >
  /** The installed browser, or none, without downloading anything. */
  readonly installed: Effect.Effect<Option.Option<HostBrowserExecutable>>
}

function failureOf(error: PlaywrightBrowserInstallerError | Error) {
  return new HostBrowserInstallFailedError(error.message, {
    missingHostDependencies: 'missingHostDependencies' in error && error.missingHostDependencies,
  })
}

/**
 * The browser a complete download left, or none while its folder lacks Playwright's marker. It is
 * in the folder Playwright names for this platform, never another `chrome-headless-shell-*` folder
 * the archive may hold: a directory lists its folders in no set order on Linux.
 */
function findInstalledBrowser(
  files: { readonly fs: FileSystem.FileSystem; readonly path: Path.Path },
  browser: PlaywrightBrowserPlan,
) {
  const { fs, path } = files
  return Effect.gen(function* () {
    const marker = path.join(browser.directory, INSTALLATION_COMPLETE_MARKER)
    const folder = browser.executableFolder
    if (folder === null || !(yield* fs.exists(marker))) return Option.none<HostBrowserExecutable>()
    const executableName = process.platform === 'win32' ? WINDOWS_EXECUTABLE_NAME : EXECUTABLE_NAME
    const executablePath = path.join(browser.directory, folder, executableName)
    const info = yield* fs.stat(executablePath)
    return info.type === 'File'
      ? Option.some({ executablePath, title: browser.title })
      : Option.none<HostBrowserExecutable>()
  }).pipe(Effect.orElseSucceed(() => Option.none<HostBrowserExecutable>()))
}

/** Playwright names no download for a system it publishes no build for, such as Ubuntu 20.04. */
function requireBuild(browser: PlaywrightBrowserPlan) {
  return browser.executableFolder === null
    ? Effect.fail(
        new HostBrowserInstallFailedError(
          'Playwright publishes no Chrome Headless Shell build for this system, so there is nothing to download. The Browser preview guide lists the systems it supports',
          { missingHostDependencies: false, retries: false },
        ),
      )
    : Effect.succeed(browser)
}

function removeHostBrowserFolders(fs: FileSystem.FileSystem, folders: readonly string[]) {
  return Effect.forEach(folders, (folder) => fs.remove(folder, { recursive: true, force: true }), {
    discard: true,
  })
}

/** The steps of one download: clear what an earlier one left, install, find what it installed. */
function performDownload(context: {
  readonly fs: FileSystem.FileSystem
  readonly files: { readonly fs: FileSystem.FileSystem; readonly path: Path.Path }
  readonly input: HostBrowserInstallInput
  readonly browser: PlaywrightBrowserPlan
  readonly installing: { progress: PlaywrightDownloadProgress | null }
}) {
  const { fs, files, input, browser, installing } = context
  return Effect.gen(function* () {
    yield* removeHostBrowserFolders(fs, [browser.directory, input.stagingPath])
    yield* fs.makeDirectory(input.stagingPath, { recursive: true })
    yield* input.installer.install((progress) => {
      installing.progress = progress
    })
    const executable = yield* findInstalledBrowser(files, browser)
    if (Option.isNone(executable)) {
      return yield* Effect.fail(
        new Error('Playwright finished, but the browser it installed was not found.'),
      )
    }
    return executable.value
  })
}

function downloadTimedOut(timeoutMs: number) {
  return new Error(`it did not finish within ${String(timeoutMs / MS_PER_MINUTE)} minutes.`)
}

/**
 * Downloads the Host's browser once (ADR 0094): never a browser that was already on the machine,
 * always the Chrome Headless Shell build the installed playwright-core pins, into the Host's own
 * folder. One download runs at a time, owned by the Host rather than by the action that started
 * it. A folder without Playwright's completion marker is never used: it is removed before a
 * download starts and after one fails, so the next action downloads it again from the start.
 */
export function makeHostBrowserInstall(input: HostBrowserInstallInput) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const files = { fs, path: yield* Path.Path }
    const hostScope = yield* Effect.scope
    const waitMs = input.waitMs ?? HOST_BROWSER_DOWNLOAD_WAIT_MS
    const downloadTimeoutMs = input.downloadTimeoutMs ?? HOST_BROWSER_DOWNLOAD_TIMEOUT_MS
    let state: InstallState = { kind: 'idle' }
    let plan: PlaywrightBrowserPlan | null = null
    /** Why the last download failed, until a caller that does not wait has been told. */
    const failure: { reason: string | null } = { reason: null }

    /**
     * What Playwright will install. A plan with no download for this system fails here, before a
     * download that could only fetch FFmpeg and find no browser.
     */
    const readPlan = Effect.suspend(() =>
      plan === null
        ? input.installer.plan.pipe(
            Effect.tap((value) => Effect.sync(() => (plan = value))),
            Effect.mapError(failureOf),
          )
        : Effect.succeed(plan),
    ).pipe(Effect.flatMap(requireBuild))

    /** Removes what a download left: the browser folder without its marker, and the archive. */
    const removePartialDownload = (browser: PlaywrightBrowserPlan) =>
      removeHostBrowserFolders(fs, [browser.directory, input.stagingPath])

    const download = (
      browser: PlaywrightBrowserPlan,
      installing: InstallState & { kind: 'installing' },
    ) =>
      performDownload({ fs, files, input, browser, installing }).pipe(
        Effect.timeoutOrElse({
          duration: downloadTimeoutMs,
          orElse: () => Effect.fail(downloadTimedOut(downloadTimeoutMs)),
        }),
        Effect.tapError(() => removePartialDownload(browser).pipe(Effect.ignore)),
        Effect.ensuring(
          fs.remove(input.stagingPath, { recursive: true, force: true }).pipe(Effect.ignore),
        ),
        Effect.mapError((error) => {
          const failed = failureOf(error instanceof Error ? error : new Error(String(error)))
          failure.reason = failed.message
          return failed
        }),
        Effect.exit,
        Effect.flatMap((exit) =>
          Effect.sync(() => {
            if (exit._tag === 'Success') {
              failure.reason = null
              state = { kind: 'installed', executable: exit.value }
              logger.info('Downloaded the Host browser', { title: browser.title })
            } else {
              state = { kind: 'idle' }
              logger.warn('The Host browser download failed', { title: browser.title })
            }
          }).pipe(Effect.andThen(Deferred.done(installing.done, exit))),
        ),
      )

    /** Starts the download unless one already runs; synchronous, so two callers start one. */
    const startDownload = (browser: PlaywrightBrowserPlan) =>
      Effect.suspend(() => {
        if (state.kind !== 'idle') return Effect.void
        failure.reason = null
        const installing: InstallState & { kind: 'installing' } = {
          kind: 'installing',
          title: browser.title,
          done: Deferred.makeUnsafe(),
          progress: null,
        }
        state = installing
        logger.info('Downloading the Host browser', { title: browser.title })
        return download(browser, installing).pipe(Effect.forkIn(hostScope), Effect.asVoid)
      })

    const installed = Effect.gen(function* () {
      if (state.kind === 'installed') {
        const current = state.executable
        if (yield* fs.exists(current.executablePath).pipe(Effect.orElseSucceed(() => false))) {
          return Option.some(current)
        }
        state = { kind: 'idle' }
      }
      if (state.kind === 'installing') return Option.none<HostBrowserExecutable>()
      const browser = yield* readPlan.pipe(Effect.option)
      if (Option.isNone(browser)) return Option.none<HostBrowserExecutable>()
      const found = yield* findInstalledBrowser(files, browser.value)
      if (Option.isSome(found) && state.kind === 'idle') {
        state = { kind: 'installed', executable: found.value }
      }
      return found
    })

    const shape: HostBrowserInstallShape = {
      installed,
      begin: beginHostBrowserInstall({
        installed,
        readPlan,
        startDownload,
        state: () => state,
        failure,
      }),
      executable: (notify) =>
        Effect.gen(function* () {
          const ready = yield* installed
          if (Option.isSome(ready)) return ready.value
          if (state.kind === 'idle') yield* startDownload(yield* readPlan)
          const current = state
          if (current.kind === 'installed') return current.executable
          if (current.kind === 'idle') {
            return yield* Effect.fail(failureOf(new Error('the download did not start.')))
          }
          notify(hostBrowserDownloadNotice(current.title))
          const finished = yield* Deferred.await(current.done).pipe(Effect.timeoutOption(waitMs))
          if (Option.isSome(finished)) return finished.value
          return yield* Effect.fail(
            new HostBrowserDownloadingError(current.title, current.progress),
          )
        }),
    }
    return shape
  })
}
