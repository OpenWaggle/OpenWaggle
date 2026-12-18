import { describe, expect, it } from 'vitest'
import type { ProcessRow } from '../app-processes'
import { hostRunning } from '../electron-bench-run'
import type { InstalledElectronApp } from '../electron-installed-app'

const APP = '/tmp/install/OpenWaggle.app'
const EXE = `${APP}/Contents/MacOS/OpenWaggle`
const ENTRY = `${APP}/Contents/Resources/app.asar/out/main`
const APPIMAGE = '/home/me/OpenWaggle.AppImage'
const MOUNT = '/tmp/.mount_OpenWaABC'

function installed(installRoot: string) {
  return {
    launcher: installRoot,
    installRoot,
    installedBytes: 0,
    downloads: {},
  } satisfies InstalledElectronApp
}

function row(pid: number, command: string) {
  return { pid, ppid: 1, rssBytes: 1, command } satisfies ProcessRow
}

const window = row(10, `${EXE} --use-mock-keychain`)
const renderer = row(11, `${EXE} --type=renderer`)

describe('whether a bench run finds its Session Host running', () => {
  it.each([
    ['an Electron Host', `${EXE} --expose-gc session-host-internal`],
    ['a Node Host on its boot entry', `${EXE} --expose-gc ${ENTRY}/host-boot.js`],
    ['a Node Host on its bundle', `${EXE} --expose-gc ${ENTRY}/host-main.js`],
  ])('finds %s', (_shape, command) => {
    expect(hostRunning(installed(APP), [window, renderer, row(12, command)])).toBe(true)
  })

  it('finds none among the app processes that are not a Host', () => {
    expect(hostRunning(installed(APP), [window, renderer])).toBe(false)
  })

  it('finds none run from another install', () => {
    const other = '/Applications/OpenWaggle.app/Contents/MacOS/OpenWaggle'
    expect(hostRunning(installed(APP), [window, row(12, `${other} session-host-internal`)])).toBe(
      false,
    )
  })

  it("finds an AppImage's Node Host in the mount the same processes show", () => {
    const host = row(
      12,
      `${MOUNT}/openwaggle --expose-gc ${MOUNT}/resources/app.asar/out/main/host-boot.js`,
    )
    expect(hostRunning(installed(APPIMAGE), [row(10, `${MOUNT}/openwaggle`), host])).toBe(true)
  })
})
