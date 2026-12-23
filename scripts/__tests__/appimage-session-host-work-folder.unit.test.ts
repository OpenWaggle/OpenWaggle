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
    { cwd: root, env: { PATH: scriptEnv().PATH ?? '/usr/bin:/bin', ...environment } },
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

  it('falls back to XDG_STATE_HOME, then ~/.local/state, then a private mktemp folder, never XDG_RUNTIME_DIR', async () => {
    const { root, shared } = await tempRoot()
    const runtime = path.join(root, 'runtime')
    const home = path.join(root, 'home')
    const state = path.join(root, 'state')
    await fs.mkdir(runtime)
    const runIn = async (environment: Readonly<Record<string, string>>) => {
      await fs.rm(path.join(root, 'extract.log'), { force: true })
      return launcherRunFolder(root, { XDG_RUNTIME_DIR: runtime, TMPDIR: shared, ...environment })
    }

    const inState = await runIn({ XDG_STATE_HOME: state, HOME: home })
    expect(path.dirname(inState)).toBe(path.join(state, 'openwaggle', 'session-host-appimage'))
    expect((await fs.stat(path.dirname(inState))).mode & 0o777).toBe(PRIVATE_MODE)

    const inHome = await runIn({ HOME: home })
    expect(path.dirname(inHome)).toBe(
      path.join(home, '.local', 'state', 'openwaggle', 'session-host-appimage'),
    )
    // An empty or relative XDG_STATE_HOME counts as unset, as the XDG spec says
    for (const relative of ['', 'state', './state']) {
      const ignored = await runIn({ XDG_STATE_HOME: relative, HOME: home })
      expect(path.dirname(ignored), relative).toBe(path.dirname(inHome))
    }
    // An extraction holds the whole image, too big for the XDG_RUNTIME_DIR tmpfs
    expect(await fs.readdir(runtime)).toEqual([])
    expect(await fs.readdir(shared)).toEqual([])

    const inTemp = await runIn({})
    expect(path.basename(path.dirname(inTemp))).toMatch(/^openwaggle-appimage\.[^/]+$/u)
    expect(path.dirname(path.dirname(inTemp))).toBe(shared)
    // The launcher removes the folder it made for itself when it exits
    expect(await fs.readdir(shared)).toEqual([])
  })
})
