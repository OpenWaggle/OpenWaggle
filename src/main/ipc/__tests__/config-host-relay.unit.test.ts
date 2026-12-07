/**
 * The window relays every Pi and project configuration channel to the Session Host and answers
 * none itself (ADR 0079, package G). Before revision 34 these handlers read the Host's files from
 * the window, which only worked while both shared a disk, and `authorization-grants:list` read
 * project grants in the window while grant and revoke already ran in the Host.
 */
import { HOST_UI_REVISION_34_CONFIG_CHANNELS } from '@shared/types/host-ui-machine-channels/config'
import { describe, expect, it, vi } from 'vitest'

const { registered } = vi.hoisted(() => ({
  registered: new Map<string, 'host' | 'window'>(),
}))

vi.mock('electron', () => ({ app: { getPath: () => '/user-data', getVersion: () => '0.0.0' } }))
vi.mock('../typed-ipc', () => {
  class RelayedHostResult {}
  return {
    hostHandle: (channel: string) => registered.set(channel, 'host'),
    relayingHandle: (channel: string) => registered.set(channel, 'window'),
    typedHandle: (channel: string) => registered.set(channel, 'window'),
    RelayedHostResult,
  }
})

const { registerFeedbackHandlers } = await import('../feedback-handler')
const { registerProfileAccessHandlers } = await import('../profile-access-handler')
const { registerProjectHandlers } = await import('../project-handler')
const { registerSettingsHandlers } = await import('../settings-handler')
const { registerSkillsHandlers } = await import('../skills-handler')
const { registerSyntaxThemeHandlers } = await import('../syntax-themes-handler')
const { registerUsageCostHandlers } = await import('../usage-cost-handler')
const { registerWagglePresetsHandlers } = await import('../waggle-presets-handler')

/** Channels GUI main calls on the Host itself, behind a dialog or client facts it keeps. */
const HOST_HALVES = new Set<string>([
  'feedback:get-host-diagnostics',
  'syntax-themes:list-project',
  'project:canonicalize-path',
])

describe('Pi and project configuration channels in the window', () => {
  registerFeedbackHandlers()
  registerProfileAccessHandlers()
  registerProjectHandlers()
  registerSettingsHandlers()
  registerSkillsHandlers()
  registerSyntaxThemeHandlers()
  registerUsageCostHandlers()
  registerWagglePresetsHandlers()

  it.each(HOST_UI_REVISION_34_CONFIG_CHANNELS.filter((channel) => !HOST_HALVES.has(channel)))(
    'relays %s to the Session Host',
    (channel) => {
      expect(registered.get(channel)).toBe('host')
    },
  )

  it.each([...HOST_HALVES])('never exposes the Host half %s to the renderer', (channel) => {
    expect(registered.has(channel)).toBe(false)
  })

  it.each(['project:select-folder', 'syntax-themes:list', 'feedback:generate-markdown'])(
    'keeps %s in the window, which orchestrates the Host half',
    (channel) => {
      expect(registered.get(channel)).toBe('window')
    },
  )
})
