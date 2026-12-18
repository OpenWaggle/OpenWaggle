import { describe, expect, it } from 'vitest'
import { prepareChromiumProfile, runChromiumAudioServiceInProcess } from '../electron-web-profile'

const SESSION_DATA_PATH = '/profiles/openwaggle/session-data'

function commandLine() {
  const switches = new Map<string, string | undefined>()
  return {
    switches,
    commandLine: {
      hasSwitch: (name: string) => switches.has(name),
      getSwitchValue: (name: string) => switches.get(name) ?? '',
      appendSwitch: (name: string, value?: string) => {
        switches.set(name, value)
      },
    },
  }
}

describe('prepareChromiumProfile', () => {
  it('points Chromium at the profile', () => {
    const recorded: string[] = []

    prepareChromiumProfile(
      SESSION_DATA_PATH,
      (path) => recorded.push(path),
      commandLine().commandLine,
    )

    expect(recorded).toEqual([SESSION_DATA_PATH])
  })

  it("bounds the profile's Chromium HTTP disk cache before the app is ready", () => {
    const { switches, commandLine: line } = commandLine()

    prepareChromiumProfile(SESSION_DATA_PATH, () => undefined, line)

    expect(Number(switches.get('disk-cache-size'))).toBeGreaterThan(0)
  })

  it('runs the audio service in process and keeps features the command line already disables', () => {
    const fresh = commandLine()
    prepareChromiumProfile(SESSION_DATA_PATH, () => undefined, fresh.commandLine)
    expect(fresh.switches.get('disable-features')).toBe('AudioServiceOutOfProcess')

    const given = commandLine()
    given.switches.set('disable-features', 'Translate,AudioServiceOutOfProcess')
    runChromiumAudioServiceInProcess(given.commandLine)
    expect(given.switches.get('disable-features')).toBe('Translate,AudioServiceOutOfProcess')

    const other = commandLine()
    other.switches.set('disable-features', 'Translate')
    runChromiumAudioServiceInProcess(other.commandLine)
    expect(other.switches.get('disable-features')).toBe('Translate,AudioServiceOutOfProcess')
  })
})
