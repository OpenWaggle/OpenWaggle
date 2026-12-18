import { describe, expect, it } from 'vitest'
import { isSessionHostCommandLine } from '../session-host-command-line'

const EXE = '/Applications/OpenWaggle.app/Contents/MacOS/OpenWaggle'
const ENTRY = '/Applications/OpenWaggle.app/Contents/Resources/app.asar/out/main'

describe("finding the Session Host among an app's processes", () => {
  it.each([
    [`${EXE} --use-mock-keychain session-host-internal --log-level info`],
    [`${EXE} --expose-gc ${ENTRY}/host-boot.js`],
    [`${EXE} --expose-gc ${ENTRY}/host-main.js`],
    [
      'C:\\OpenWaggle\\OpenWaggle.exe --expose-gc C:\\OpenWaggle\\resources\\app.asar\\out\\main\\host-boot.js',
    ],
  ])('names %s a Host', (command) => {
    expect(isSessionHostCommandLine(command)).toBe(true)
  })

  it.each([
    [`${EXE} --use-mock-keychain`],
    [`${EXE} run --project x`],
    [`${EXE} --expose-gc ${ENTRY}/host-main.js.map`],
    [
      `/bin/sh -c app=$1 openwaggle-appimage-session-host /home/me/OpenWaggle.AppImage openwaggle resources/app.asar/out/main/host-boot.js --expose-gc`,
    ],
  ])('does not name %s a Host', (command) => {
    expect(isSessionHostCommandLine(command)).toBe(false)
  })
})
