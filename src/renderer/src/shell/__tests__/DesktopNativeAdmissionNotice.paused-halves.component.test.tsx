import {
  type DesktopToolsPaused,
  desktopToolsPausedNotice,
} from '@shared/domain/desktop-tools-paused-notice'
import { act, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DesktopNativeAdmissionNotice } from '../DesktopNativeAdmissionNotice'
import { useDesktopNativeAdmissionStore } from '../desktop-native-admission-store'

const getIssue = vi.hoisted(() => vi.fn<() => Promise<string | null>>())
vi.mock('@/shared/lib/ipc', () => ({
  api: {
    getDesktopNativeAdmissionIssue: getIssue,
    recoverDesktopNativeAdmission: vi.fn(),
    onDesktopNativeAdmissionChanged: () => () => undefined,
  },
}))

beforeEach(() => {
  useDesktopNativeAdmissionStore.setState({ loading: 'idle', notice: { kind: 'hidden' } })
})

const count = (text: string, part: string) => text.split(part).length - 1

// The notice GUI main sends for each pair of paused halves reads as one notice (round 4 QA: an
// old version that crashed with a terminal open printed two notices one after the other).
describe('the paused desktop tools notice for each paused half', () => {
  it.each<[string, DesktopToolsPaused, readonly string[]]>([
    ['the window', { window: true, terminals: null }, ['browser previews']],
    [
      'terminals after an unexpected stop',
      { window: false, terminals: 'unexpected-stop' },
      ['stopped unexpectedly', 'New terminals work'],
    ],
    [
      'terminals of the previous version',
      { window: false, terminals: 'previous-version' },
      ['previous OpenWaggle version', 'New terminals work'],
    ],
    [
      'the window and terminals after an unexpected stop',
      { window: true, terminals: 'unexpected-stop' },
      ['stopped unexpectedly', 'browser previews', 'new terminals work', 'Git operation'],
    ],
    [
      'the window and terminals of the previous version',
      { window: true, terminals: 'previous-version' },
      ['previous OpenWaggle version', 'browser previews', 'new terminals work', 'Git operation'],
    ],
  ])('shows one notice when %s are paused', async (_name, paused, names) => {
    getIssue.mockResolvedValue(desktopToolsPausedNotice(paused))
    render(<DesktopNativeAdmissionNotice placement="top" />)
    act(() => useDesktopNativeAdmissionStore.getState().load())

    const status = await screen.findByRole('region', { name: 'Desktop tools status' })
    const text = status.textContent ?? ''
    for (const name of names) expect(text).toContain(name)
    for (const once of ['Desktop tools are paused.', 'are unavailable', 'choose Recover']) {
      expect({ once, times: count(text, once) }).toEqual({ once, times: 1 })
    }
    expect(screen.getAllByRole('button', { name: 'Recover desktop tools' })).toHaveLength(1)
  })
})
