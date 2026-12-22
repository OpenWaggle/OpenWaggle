import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it } from 'vitest'
import { appImageSessionHostLauncherSourcePath } from '../../src/main/test-support/appimage-session-host-launcher-source'
import { scriptEnv } from '../support/env'
import { execFailure } from '../test-support/exec-failure'

const execFileAsync = promisify(execFile)
const PRIVATE_MODE = 0o700

/**
 * Runs the AppImage Host launcher with an image that neither mounts nor extracts, so it stops right
 * after creating its run folder. The image records the folder it was asked to extract into.
 */
async function launcherRunFolder(root: string, environment: Readonly<Record<string, string>>) {
  const app = path.join(root, 'OpenWaggle.AppImage')
  const log = path.join(root, 'extract.log')
  await fs.writeFile(
    app,
    `#!/bin/sh\n[ "$1" = "--appimage-extract" ] && pwd -P >> "${log}"\nexit 1\n`,
    { mode: 0o755 },
  )
  const script = await fs.readFile(appImageSessionHostLauncherSourcePath, 'utf8')
  const result = await execFileAsync(
    '/bin/sh',
    ['-c', script, 'openwaggle-appimage-session-host', app, 'openwaggle', 'host.js', '--gc'],
    { env: { PATH: scriptEnv().PATH ?? '/usr/bin:/bin', ...environment } },
  ).catch(execFailure)
  expect('code' in result ? result.code : 0).toBe(1)
  return (await fs.readFile(log, 'utf8')).trim()
}

describe('the AppImage Host launcher work folder (ADR 0090)', () => {
  const cleanups: (() => Promise<void>)[] = []

  afterEach(async () => {
    while (cleanups.length > 0) await cleanups.pop()?.()
  })

  async function tempRoot() {
    const root = await fs.realpath(
      await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-appimage-work-')),
    )
    cleanups.push(() => fs.rm(root, { recursive: true, force: true }))
    const shared = path.join(root, 'tmp')
    await fs.mkdir(shared)
    return { root, shared }
  }

  it("keeps its run folder in the Host's user data, which the app always passes", async () => {
    const { root, shared } = await tempRoot()
    const userData = path.join(root, 'user-data')
    const runtime = path.join(root, 'runtime')
    await fs.mkdir(runtime)

    const run = await launcherRunFolder(root, {
      OPENWAGGLE_USER_DATA_DIR: userData,
      XDG_RUNTIME_DIR: runtime,
      TMPDIR: shared,
    })

    expect(path.dirname(run)).toBe(path.join(userData, 'session-host-appimage'))
    expect((await fs.stat(path.dirname(run))).mode & 0o777).toBe(PRIVATE_MODE)
    expect(await fs.readdir(shared)).toEqual([])
  })

  it('falls back to XDG_RUNTIME_DIR, then a private mktemp folder, never a shared fixed name', async () => {
    const { root, shared } = await tempRoot()
    const runtime = path.join(root, 'runtime')
    await fs.mkdir(runtime)

    const inRuntime = await launcherRunFolder(root, { XDG_RUNTIME_DIR: runtime, TMPDIR: shared })
    expect(path.dirname(inRuntime)).toBe(path.join(runtime, 'openwaggle-appimage'))
    expect((await fs.stat(path.dirname(inRuntime))).mode & 0o777).toBe(PRIVATE_MODE)
    expect(await fs.readdir(shared)).toEqual([])

    await fs.rm(path.join(root, 'extract.log'))
    const inTemp = await launcherRunFolder(root, { TMPDIR: shared })
    expect(path.basename(path.dirname(inTemp))).toMatch(/^openwaggle-appimage\.[^/]+$/u)
    expect(path.dirname(path.dirname(inTemp))).toBe(shared)
    // The launcher removes the folder it made for itself when it exits
    expect(await fs.readdir(shared)).toEqual([])
  })
})
