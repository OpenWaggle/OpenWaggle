import type { NotificationSoundId } from '@shared/types/desktop-notification'
import { act, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderInMemoryRouter } from '@/test-utils/memory-router'
import { usePopOutDesktopNotifications } from '../usePopOutDesktopNotifications'

type SoundListener = (payload: { readonly sound: NotificationSoundId }) => void

const harness = vi.hoisted(() => {
  const sounds: SoundListener[] = []
  return {
    sounds,
    playNotificationSound: vi.fn(async (_sound: NotificationSoundId) => undefined),
    setDesktopNotificationViewingSession: vi.fn(async (_sessionId: string | null) => undefined),
    onDesktopNotificationSound: vi.fn((listener: SoundListener) => {
      sounds.push(listener)
      return () => {
        sounds.splice(sounds.indexOf(listener), 1)
      }
    }),
    onDesktopNotificationOpenScheduledTask: vi.fn(() => () => {}),
    onDesktopNotificationPermissionChanged: vi.fn(() => () => {}),
  }
})

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    setDesktopNotificationViewingSession: harness.setDesktopNotificationViewingSession,
    onDesktopNotificationSound: harness.onDesktopNotificationSound,
    onDesktopNotificationOpenScheduledTask: harness.onDesktopNotificationOpenScheduledTask,
    onDesktopNotificationPermissionChanged: harness.onDesktopNotificationPermissionChanged,
  }),
}))

vi.mock('../../lib/notification-sounds', () => ({
  playNotificationSound: harness.playNotificationSound,
}))

const SESSION = '11111111-1111-4111-8111-111111111111'

function PopOutNotifications() {
  usePopOutDesktopNotifications()
  return null
}

describe('a Session pop-out and Desktop notifications', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    harness.sounds.length = 0
  })

  it('reports the Session it shows, and none once it goes', async () => {
    const view = await renderInMemoryRouter(<PopOutNotifications />, `/sessions/${SESSION}`)

    await waitFor(() =>
      expect(harness.setDesktopNotificationViewingSession).toHaveBeenLastCalledWith(SESSION),
    )
    view.unmount()
    await waitFor(() =>
      expect(harness.setDesktopNotificationViewingSession).toHaveBeenLastCalledWith(null),
    )
  })

  it('plays the sound it is asked for, and leaves Scheduled tasks and the blocked notice alone', async () => {
    const view = await renderInMemoryRouter(<PopOutNotifications />, `/sessions/${SESSION}`)

    expect(harness.sounds).toHaveLength(1)
    act(() => harness.sounds[0]?.({ sound: 'chime' }))
    expect(harness.playNotificationSound).toHaveBeenCalledExactlyOnceWith('chime')
    expect(harness.onDesktopNotificationOpenScheduledTask).not.toHaveBeenCalled()
    expect(harness.onDesktopNotificationPermissionChanged).not.toHaveBeenCalled()

    view.unmount()
    expect(harness.sounds).toHaveLength(0)
  })
})
