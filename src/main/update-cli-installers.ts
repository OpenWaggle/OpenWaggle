import { decodeUnknownOrThrow, Schema } from '@shared/schema'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import * as ChildProcess from 'effect/process/ChildProcess'
import { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner'
import { sha256 } from './adapters/platform/hashing'
import { temporaryDirectory } from './adapters/platform/platform-info'
import { CliError } from './cli-error'
import { appLifecycle } from './desktop-shell/app-lifecycle'
import { appPaths } from './desktop-shell/app-paths'
import { launchExternalApplication } from './desktop-ui'
import { getEnvWithOverrides } from './env'
import { packagedResourcesDirectory } from './packaged-resources'
import { platformPath, runPlatformEffect } from './platform/platform-services'

const INSTALLER_FAILURE_EXIT_CODE = 1
const WINDOWS_INSTALLER_MODE = 0o700
const releaseSchema = Schema.Struct({
  tag_name: Schema.String,
  assets: Schema.Array(Schema.Struct({ name: Schema.String, browser_download_url: Schema.String })),
})

const HTTP_NOT_FOUND = 404

export async function releaseForTag(tag: string) {
  const response = await fetch(
    `https://api.github.com/repos/OpenWaggle/OpenWaggle/releases/tags/${encodeURIComponent(tag)}`,
    { headers: { accept: 'application/vnd.github+json' } },
  )
  if (response.status === HTTP_NOT_FOUND) {
    throw new CliError('not_found', `OpenWaggle release ${tag} was not found.`)
  }
  // A rate limit or server error is not a missing release.
  if (!response.ok) {
    throw new Error(`Looking up OpenWaggle release ${tag} failed with HTTP ${response.status}.`)
  }
  return decodeUnknownOrThrow(releaseSchema, await response.json())
}

/** Installs an exact release through the bundled shell installer without opening the app. */
export async function runBundledInstaller(tag: string) {
  const path = platformPath()
  // Electron-only, so resourcesPath is set; the shared helper keeps one rule for shipped files.
  const installerPath = appLifecycle.isPackaged()
    ? path.join(packagedResourcesDirectory(appPaths.appRoot()), 'openwaggle-install.sh')
    : path.join(appPaths.appRoot(), 'scripts', 'install.sh')
  // Ctrl-C reaches the installer too, which cancels and restores the app; this process must not
  // quit first with status 0, so the installer's own status is the result.
  const stopHoldingQuit = appLifecycle.onBeforeQuit((event) => event.preventDefault())
  try {
    const status = await runPlatformEffect(
      Effect.scoped(
        Effect.gen(function* () {
          const spawner = yield* ChildProcessSpawner
          // A terminal update runs with the desktop app closed and must not open a window. The
          // installer stays in this terminal's process group, so the terminal's Ctrl-C reaches it.
          const installer = yield* spawner.spawn(
            ChildProcess.make('bash', [installerPath], {
              stdin: 'inherit',
              stdout: 'inherit',
              stderr: 'inherit',
              detached: false,
              env: getEnvWithOverrides({ OPENWAGGLE_RELEASE_TAG: tag, OPENWAGGLE_NO_LAUNCH: '1' }),
            }),
          )
          return yield* installer.exitStatus
        }),
      ),
    )
    return status._tag === 'Exited' ? status.code : INSTALLER_FAILURE_EXIT_CODE
  } finally {
    stopHoldingQuit()
  }
}

async function download(url: string) {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`Download failed with HTTP ${response.status}.`)
  return new Uint8Array(await response.arrayBuffer())
}

/** Downloads and verifies the NSIS installer; returns a launcher, so nothing stops until it is ready. */
export async function prepareWindowsInstaller(tag: string) {
  const release = await releaseForTag(tag)
  const installer = release.assets.find((asset) => asset.name.endsWith('-x64.exe'))
  const checksums = release.assets.find((asset) => asset.name === 'SHA256SUMS.txt')
  if (!installer || !checksums) {
    throw new Error(`Release ${tag} is missing Windows verification assets.`)
  }
  const [contents, checksumContents] = await Promise.all([
    download(installer.browser_download_url),
    download(checksums.browser_download_url),
  ])
  const expected = new TextDecoder()
    .decode(checksumContents)
    .split('\n')
    .find((line) => line.trimEnd().endsWith(` ${installer.name}`))
    ?.trim()
    .split(/\s+/u)[0]
  const actual = sha256(contents, 'hex')
  if (!expected || expected !== actual) {
    throw new Error(`Release ${tag} failed checksum verification.`)
  }
  const destination = await runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const file = path.join(
        temporaryDirectory(),
        `openwaggle-update-${globalThis.crypto.randomUUID()}.exe`,
      )
      yield* fs.writeFile(file, contents, { mode: WINDOWS_INSTALLER_MODE })
      return file
    }),
  )
  return {
    launch: () => launchExternalApplication(destination, ['/S']),
    discard: () =>
      runPlatformEffect(
        Effect.flatMap(FileSystem.FileSystem, (fs) => fs.remove(destination, { force: true })),
      ),
  }
}
