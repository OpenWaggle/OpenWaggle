import { describe, expect, it } from 'vitest'
import { isSessionHostCommandLine } from '../session-host-command-line'

const EXE = '/Applications/OpenWaggle.app/Contents/MacOS/OpenWaggle'
const ENTRY = '/Applications/OpenWaggle.app/Contents/Resources/app.asar/out/main'
const CHECKOUT = '/work/checkout'
const ELECTRON = `${CHECKOUT}/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron`
const WINDOWS_EXE = 'C:\\OpenWaggle\\OpenWaggle.exe'
const APPIMAGE = '/home/me/OpenWaggle.AppImage'

describe("finding the Session Host among an app's processes", () => {
  it.each([
    // The Electron Host every app before ADR 0090 starts with its internal command.
    [`${EXE} --expose-gc session-host-internal`],
    [`${EXE} --expose-gc --use-mock-keychain session-host-internal`],
    [`${ELECTRON} --expose-gc ${CHECKOUT} session-host-internal`],
    [
      `${APPIMAGE} --expose-gc --no-sandbox --password-store=basic --ozone-platform=x11 session-host-internal`,
    ],
    [`${WINDOWS_EXE} --expose-gc session-host-internal`],
    // Electron as Node running the Host's Node entry (ADR 0090): its boot entry or its bundle.
    [`${EXE} --expose-gc ${ENTRY}/host-boot.js`],
    [`${EXE} --expose-gc ${ENTRY}/host-main.js`],
    [`${ELECTRON} --expose-gc ${CHECKOUT}/out/main/host-boot.js`],
    [`${WINDOWS_EXE} --expose-gc C:\\OpenWaggle\\resources\\app.asar\\out\\main\\host-boot.js`],
    // An entry path with a space, quoted on the command line.
    [
      '"C:\\Program Files\\OpenWaggle\\OpenWaggle.exe" --expose-gc "C:\\Program Files\\OpenWaggle\\resources\\app.asar\\out\\main\\host-boot.js"',
    ],
    [
      `'/home/me/My Apps/openwaggle/openwaggle' --expose-gc '/home/me/My Apps/openwaggle/resources/app.asar/out/main/host-main.js'`,
    ],
  ])('names %s a Host', (command) => {
    expect(isSessionHostCommandLine(command)).toBe(true)
  })

  it.each([
    [`${EXE} --use-mock-keychain`],
    [`${ELECTRON} ${CHECKOUT}`],
    [`${EXE} run --project x`],
    [`${EXE} --expose-gc ${ENTRY}/host-main.js.map`],
    [`${EXE} --expose-gc ${ENTRY}/ghost-main.js`],
    [`${EXE} --expose-gc "${ENTRY}/host-main.js.map"`],
    [`${EXE} --expose-gc '${ENTRY}/ghost-main.js'`],
    // An AppImage's Host launcher shell names the entry but is not the Host.
    [
      `/bin/sh -c app=$1 openwaggle-appimage-session-host ${APPIMAGE} openwaggle resources/app.asar/out/main/host-boot.js --expose-gc`,
    ],
  ])('does not name %s a Host', (command) => {
    expect(isSessionHostCommandLine(command)).toBe(false)
  })
})
