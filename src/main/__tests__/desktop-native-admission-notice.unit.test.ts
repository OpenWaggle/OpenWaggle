import { desktopToolsPausedNotice } from '@shared/domain/desktop-tools-paused-notice'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const requestGuiMachine = vi.hoisted(() =>
  vi.fn<(channel: string, laneKey: string, args: readonly unknown[]) => Promise<unknown>>(),
)
vi.mock('../session-host/gui-machine-client', () => ({
  requestGuiMachine,
  onGuiMachineReconnected: () => undefined,
}))
vi.mock('../utils/broadcast', () => ({ broadcastToWindows: vi.fn() }))

const inDoubt = (legacy: boolean) => ({ ownerKeys: ['session-1'], workingPaths: ['/repo'], legacy })

/** A fresh module: the window's half is process state that only a recovery clears. */
async function admission(windowPaused: boolean, terminals: ReturnType<typeof inDoubt> | null) {
  vi.resetModules()
  const module = await import('../desktop-native-admission')
  if (windowPaused) module.quarantineDesktopNativeAdmission({ recover: async () => undefined })
  requestGuiMachine.mockResolvedValueOnce(terminals)
  return module.readDesktopNativeAdmissionIssue()
}

const count = (text: string, part: string) => text.split(part).length - 1

beforeEach(() => requestGuiMachine.mockReset())

// One notice, whichever halves are paused (round 4 QA: an old version that crashed with a
// terminal open printed the window's notice and the terminals' notice one after the other).
describe('the paused desktop tools notice', () => {
  it.each([
    ['the window', true, null, ['window closed', 'If no Git operation was interrupted']],
    ['terminals after an unexpected stop', false, inDoubt(false), ['stopped unexpectedly']],
    ['terminals of the previous version', false, inDoubt(true), ['previous OpenWaggle version']],
    [
      'the window and terminals after an unexpected stop',
      true,
      inDoubt(false),
      ['stopped unexpectedly', 'browser previews', 'Git operation', 'new terminals work'],
    ],
    [
      'the window and terminals of the previous version',
      true,
      inDoubt(true),
      ['previous OpenWaggle version', 'browser previews', 'Git operation', 'new terminals work'],
    ],
  ])('says once that %s are paused', async (_name, windowPaused, terminals, names) => {
    const notice = (await admission(windowPaused, terminals)) ?? ''

    for (const part of names) expect(notice.toLowerCase()).toContain(part.toLowerCase())
    for (const once of ['Desktop tools are paused.', 'are unavailable', 'Recover desktop tools']) {
      expect({ once, times: count(notice, once) }).toEqual({ once, times: 1 })
    }
    expect(count(notice, 'without confirming')).toBeLessThanOrEqual(1)
  })

  it('keeps the words of a window paused for another reason, then the terminals notice', async () => {
    vi.resetModules()
    const module = await import('../desktop-native-admission')
    module.quarantineDesktopNativeAdmission({ reason: 'Ownership is uncertain.' })
    requestGuiMachine.mockResolvedValueOnce(inDoubt(true))

    await expect(module.readDesktopNativeAdmissionIssue()).resolves.toBe(
      `Ownership is uncertain. ${desktopToolsPausedNotice({ window: false, terminals: 'previous-version' })}`,
    )
  })

  it('shows nothing when nothing is paused', async () => {
    await expect(admission(false, null)).resolves.toBeNull()
  })
})
