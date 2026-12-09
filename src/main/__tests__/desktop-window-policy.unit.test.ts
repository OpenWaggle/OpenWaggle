import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  automation: false,
  setActivationPolicy: vi.fn(),
}))

vi.mock('../desktop-automation-policy', () => ({ isAutomationMode: () => mocks.automation }))
vi.mock('../desktop-shell/system-integration', () => ({
  systemIntegration: { setActivationPolicy: mocks.setActivationPolicy },
}))
vi.mock('../desktop-shell/app-lifecycle', () => ({ appLifecycle: {} }))
vi.mock('../desktop-shell/desktop-windows', () => ({ desktopWindows: {} }))
vi.mock('../application-menu', () => ({ configureApplicationMenu: vi.fn() }))

const { joinDockAsDesktopApp } = await import('../desktop-window-policy')

beforeEach(() => {
  mocks.automation = false
  mocks.setActivationPolicy.mockClear()
})

describe('joinDockAsDesktopApp', () => {
  it('makes the macOS desktop app a regular Dock app, since its bundle starts outside the Dock', () => {
    joinDockAsDesktopApp('darwin')

    expect(mocks.setActivationPolicy).toHaveBeenCalledExactlyOnceWith('regular')
  })

  it('keeps an automated run out of the Dock', () => {
    mocks.automation = true

    joinDockAsDesktopApp('darwin')

    expect(mocks.setActivationPolicy).not.toHaveBeenCalled()
  })

  it('does nothing outside macOS', () => {
    joinDockAsDesktopApp('linux')
    joinDockAsDesktopApp('win32')

    expect(mocks.setActivationPolicy).not.toHaveBeenCalled()
  })
})
