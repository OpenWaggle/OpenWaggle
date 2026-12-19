import * as Effect from 'effect/Effect'
import * as Stream from 'effect/Stream'
import * as ChildProcess from 'effect/process/ChildProcess'
import { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner'
import type { ChildScriptRuntimeShape } from '../../ports/desktop-shell/child-runtime'

/** The browser the Host downloads: Playwright's Chrome Headless Shell for its pinned release. */
export const HOST_BROWSER_PLAYWRIGHT_NAME = 'chromium-headless-shell'

const INSTALL_LOCATION = /^\s*Install location:\s+(.+?)\s*$/u
const DOWNLOAD_URL = /^\s*Download url:\s+(\S+)\s*$/u
/** The archive's name at the end of its download URL, which is also the folder it unpacks. */
const ARCHIVE_NAME = /\/([^/?#]+)\.zip(?:[?#].*)?$/u
const PROGRESS = /(\d{1,3})% of ([\d.]+) MiB/u
const MISSING_DEPENDENCIES = /Host system is missing dependencies/iu
const DOWNLOADING_PREFIX = 'Downloading '
const OUTPUT_TAIL_LENGTH = 2_000
/**
 * How long a stopped installer gets after SIGTERM before SIGKILL: without it a child that ignores
 * SIGTERM keeps the download's timeout, and every browser action behind it, waiting for ever.
 */
export const PLAYWRIGHT_INSTALLER_FORCE_KILL_AFTER = '3 seconds'
const PERCENT_COMPLETE = 100

/** What Playwright said it will install: its own title and the folder it installs into. */
export interface PlaywrightBrowserPlan {
  readonly title: string
  readonly directory: string
  /**
   * The folder in `directory` that holds the executable: Playwright downloads this platform's
   * archive (`chrome-headless-shell-linux64.zip`), which unpacks into a folder of the same name.
   * None when Playwright has no build for this platform.
   */
  readonly executableFolder: string | null
}

export interface PlaywrightDownloadProgress {
  readonly percent: number
  readonly totalMiB: number
}

export class PlaywrightBrowserInstallerError extends Error {
  /** Playwright reported libraries this Linux host lacks (`openwaggle browser setup`). */
  readonly missingHostDependencies: boolean

  constructor(message: string, options: { readonly output: string; readonly cause?: unknown }) {
    super(message, options.cause === undefined ? {} : { cause: options.cause })
    this.name = 'PlaywrightBrowserInstallerError'
    this.missingHostDependencies = MISSING_DEPENDENCIES.test(options.output)
  }
}

export interface PlaywrightBrowserInstallerShape {
  readonly plan: Effect.Effect<PlaywrightBrowserPlan, PlaywrightBrowserInstallerError>
  readonly install: (
    onProgress: (progress: PlaywrightDownloadProgress) => void,
  ) => Effect.Effect<void, PlaywrightBrowserInstallerError>
}

export interface PlaywrightBrowserInstallerInput {
  /** The script runtime that runs playwright-core's command line (Electron as Node, or Node). */
  readonly runtime: Pick<ChildScriptRuntimeShape, 'executable' | 'environment'>
  readonly cliPath: string
  /** `PLAYWRIGHT_BROWSERS_PATH`: the folder Playwright installs its browsers into. */
  readonly browsersPath: string
  /** The temporary folder Playwright downloads the archive into before it unpacks it. */
  readonly stagingPath: string
  /** The rest of the child's environment: the safe base, proxies and a download mirror. */
  readonly environment: Readonly<Record<string, string | undefined>>
}

/** The first block of `install --dry-run`: the title line, then its install location. */
export function parsePlaywrightInstallPlan(output: string) {
  const lines = output.split(/\r?\n/u)
  const locationIndex = lines.findIndex((line) => INSTALL_LOCATION.test(line))
  const directory = INSTALL_LOCATION.exec(lines[locationIndex] ?? '')?.[1]
  const title = lines[locationIndex - 1]?.trim()
  if (directory === undefined || title === undefined || title.length === 0) return null
  const downloadUrl = DOWNLOAD_URL.exec(lines[locationIndex + 1] ?? '')?.[1]
  const executableFolder = ARCHIVE_NAME.exec(downloadUrl ?? '')?.[1] ?? null
  return { title, directory, executableFolder } satisfies PlaywrightBrowserPlan
}

/** Playwright's progress line when it does not write to a terminal: `|■■■ | 40% of 110.3 MiB`. */
export function parsePlaywrightDownloadProgress(line: string) {
  const match = PROGRESS.exec(line)
  if (!match) return null
  const [, percentText, totalText] = match
  const percent = Number(percentText)
  const totalMiB = Number(totalText)
  if (!Number.isFinite(percent) || !Number.isFinite(totalMiB) || percent > PERCENT_COMPLETE) {
    return null
  }
  return { percent, totalMiB } satisfies PlaywrightDownloadProgress
}

/** The download mirror variables Playwright reads for Chrome Headless Shell, most specific first. */
const DOWNLOAD_HOST_VARIABLES = ['PLAYWRIGHT_CHROMIUM_DOWNLOAD_HOST', 'PLAYWRIGHT_DOWNLOAD_HOST']
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]'])

/**
 * Why the environment's download mirror is refused, or null. Playwright checks only that the
 * archive has the size the server announced, not a checksum, so the browser comes over https://,
 * or plain http:// from this machine only, where nobody on the network can change it.
 */
export function playwrightDownloadHostRefusal(
  environment: Readonly<Record<string, string | undefined>>,
) {
  for (const name of DOWNLOAD_HOST_VARIABLES) {
    const value = environment[name]
    if (value === undefined || value === '') continue
    const url = URL.parse(value)
    const secure =
      url?.protocol === 'https:' || (url?.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname))
    if (!secure) {
      return `${name} is ${value}, and the Session Host downloads its browser only from an https:// address. Change or unset ${name} in the Session Host's environment and restart it.`
    }
  }
  return null
}

function tail(output: string) {
  return output.length > OUTPUT_TAIL_LENGTH ? output.slice(-OUTPUT_TAIL_LENGTH) : output
}

/**
 * Runs playwright-core's own `install` command for Chrome Headless Shell, the installer Playwright
 * ships, with the browser folder and the download's temporary folder set to Host-owned folders.
 * Playwright unpacks into the browser folder and writes `INSTALLATION_COMPLETE` last; it also
 * installs its FFmpeg build beside it, as it does for every browser.
 */
export function makePlaywrightBrowserInstaller(input: PlaywrightBrowserInstallerInput) {
  return Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner

    const command = (args: readonly string[]) =>
      ChildProcess.make(input.runtime.executable(), [input.cliPath, ...args], {
        stdin: 'ignore',
        env: input.runtime.environment({
          ...input.environment,
          PLAYWRIGHT_BROWSERS_PATH: input.browsersPath,
          // Playwright's download child writes the archive to the system temporary folder.
          TMPDIR: input.stagingPath,
          TMP: input.stagingPath,
          TEMP: input.stagingPath,
        }),
        extendEnv: false,
        forceKillAfter: PLAYWRIGHT_INSTALLER_FORCE_KILL_AFTER,
      })

    /** Runs the command line, handing each output line to `onLine`; fails with its output. */
    const run = (args: readonly string[], onLine: (line: string) => void) =>
      Effect.gen(function* () {
        const refusal = playwrightDownloadHostRefusal(input.environment)
        if (refusal !== null) {
          return yield* Effect.fail(new PlaywrightBrowserInstallerError(refusal, { output: '' }))
        }
        let output = ''
        const handle = yield* spawner.spawn(command(args))
        yield* handle.all.pipe(
          Stream.decodeText(),
          Stream.splitLines,
          Stream.runForEach((line) =>
            Effect.sync(() => {
              output = tail(`${output}${line}\n`)
              onLine(line)
            }),
          ),
        )
        const exitCode = yield* handle.exitCode
        if (exitCode !== 0) {
          return yield* Effect.fail(
            new PlaywrightBrowserInstallerError(
              `Playwright's installer exited with code ${String(exitCode)}: ${output.trim()}`,
              { output },
            ),
          )
        }
        return output
      }).pipe(
        Effect.scoped,
        Effect.mapError((cause) =>
          cause instanceof PlaywrightBrowserInstallerError
            ? cause
            : new PlaywrightBrowserInstallerError(
                `Playwright's installer could not run: ${cause.message}`,
                { output: '', cause },
              ),
        ),
      )

    const shape: PlaywrightBrowserInstallerShape = {
      plan: run(['install', '--dry-run', HOST_BROWSER_PLAYWRIGHT_NAME], () => undefined).pipe(
        Effect.flatMap((output) => {
          const plan = parsePlaywrightInstallPlan(output)
          return plan === null
            ? Effect.fail(
                new PlaywrightBrowserInstallerError(
                  `Playwright did not say where it installs ${HOST_BROWSER_PLAYWRIGHT_NAME}.`,
                  { output },
                ),
              )
            : Effect.succeed(plan)
        }),
      ),
      install: (onProgress) => {
        // Playwright downloads FFmpeg after the browser; only the browser's progress is reported.
        let downloadingBrowser = false
        return run(['install', HOST_BROWSER_PLAYWRIGHT_NAME], (line) => {
          if (line.startsWith(DOWNLOADING_PREFIX)) {
            downloadingBrowser = line.includes(`playwright ${HOST_BROWSER_PLAYWRIGHT_NAME} `)
          }
          const progress = downloadingBrowser ? parsePlaywrightDownloadProgress(line) : null
          if (progress !== null) onProgress(progress)
        }).pipe(Effect.asVoid)
      },
    }
    return shape
  })
}
