import fs from 'node:fs/promises'
import path from 'node:path'
import * as NodeServices from '@effect/platform-node/NodeServices'
import { Effect, Option } from 'effect'
import { describe, expect, it } from 'vitest'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { INSTALLATION_COMPLETE_MARKER, makeHostBrowserInstall } from '../host-browser-install'
import type { PlaywrightBrowserInstallerShape } from '../playwright-browser-installer'

const EXECUTABLE =
  process.platform === 'win32' ? 'chrome-headless-shell.exe' : 'chrome-headless-shell'
const PLATFORM_FOLDER = 'chrome-headless-shell-test'
/** Other platforms' folders, several, so a lookup by listing order meets one first on any disk. */
const OTHER_FOLDERS = [
  'chrome-headless-shell-linux-arm64',
  'chrome-headless-shell-linux64',
  'chrome-headless-shell-mac-arm64',
  'chrome-headless-shell-mac-x64',
  'chrome-headless-shell-win64',
]

/*
 * CI on Linux under Bun: the download test's archive holds every platform's folder, and the Host
 * took the first `chrome-headless-shell-*` folder its directory listed, in no set order there,
 * instead of the one Playwright names for this platform.
 */
describe('the Host browser a finished download left', () => {
  it("is in the folder Playwright names for this platform, never another platform's", async () => {
    const root = await temporaryTestDirectory('host-browser-folder-')
    const directory = path.join(root, 'browsers', 'chromium_headless_shell-1255')
    for (const folder of [...OTHER_FOLDERS, PLATFORM_FOLDER]) {
      await fs.mkdir(path.join(directory, folder), { recursive: true })
      await fs.writeFile(path.join(directory, folder, EXECUTABLE), folder)
    }
    await fs.writeFile(path.join(directory, INSTALLATION_COMPLETE_MARKER), '')
    const installer: PlaywrightBrowserInstallerShape = {
      plan: Effect.succeed({
        title: 'Chrome Headless Shell',
        directory,
        executableFolder: PLATFORM_FOLDER,
      }),
      install: () => Effect.die('a finished download is never downloaded again'),
    }

    const installed = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const install = yield* makeHostBrowserInstall({
            installer,
            stagingPath: path.join(root, 'downloads'),
          })
          return yield* install.installed
        }),
      ).pipe(Effect.provide(NodeServices.layer)),
    )

    expect(Option.getOrNull(installed)?.executablePath).toBe(
      path.join(directory, PLATFORM_FOLDER, EXECUTABLE),
    )
  })
})
