import fs from 'node:fs/promises'
import path from 'node:path'
import * as NodeServices from '@effect/platform-node/NodeServices'
import { Effect, Fiber } from 'effect'
import { describe, expect, it } from 'vitest'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { makePlaywrightBrowserInstaller } from '../playwright-browser-installer'

const TEST_TIMEOUT_MS = 30_000
const PID_POLL_MS = 20

/**
 * An installer that ignores SIGTERM, as a child stuck in a download can: it writes its pid into the
 * download's temporary folder (its TMPDIR) and then never exits on its own.
 */
const STUBBORN_INSTALLER = `
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')
process.on('SIGTERM', () => {})
writeFileSync(join(process.env.TMPDIR, 'installer.pid'), String(process.pid))
setInterval(() => {}, 1000)
`

/** The installer's pid, once it has written it; the test's timeout bounds the wait. */
async function readPid(file: string) {
  let text = await fs.readFile(file, 'utf8').catch(() => '')
  while (text === '') {
    await new Promise((resolve) => setTimeout(resolve, PID_POLL_MS))
    text = await fs.readFile(file, 'utf8').catch(() => '')
  }
  return Number(text)
}

function isRunning(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

// Runs on macOS and Linux. Windows has no SIGTERM for a child to ignore: Node ends it outright.
describe.skipIf(process.platform === 'win32')("Playwright's installer for the Host browser", () => {
  it(
    'kills an installer that ignores SIGTERM once the download is stopped',
    async () => {
      const root = await temporaryTestDirectory('host-browser-installer-')
      const cliPath = path.join(root, 'stubborn-cli.cjs')
      const stagingPath = path.join(root, 'downloads')
      await fs.writeFile(cliPath, STUBBORN_INSTALLER)
      await fs.mkdir(stagingPath)

      const pid = await Effect.runPromise(
        Effect.gen(function* () {
          const installer = yield* makePlaywrightBrowserInstaller({
            runtime: { executable: () => process.execPath, environment: (value) => value },
            cliPath,
            browsersPath: path.join(root, 'browsers'),
            stagingPath,
            environment: {},
          })
          const download = yield* Effect.forkChild(installer.install(() => undefined))
          const child = yield* Effect.promise(() =>
            readPid(path.join(stagingPath, 'installer.pid')),
          )
          // The download's timeout, or the Host's scope closing, stops it the same way.
          yield* Fiber.interrupt(download)
          return child
        }).pipe(Effect.provide(NodeServices.layer)),
      )

      expect(isRunning(pid)).toBe(false)
    },
    TEST_TIMEOUT_MS,
  )
})
