import { describe, expect, it, vi } from 'vitest'
import { forwardDesktopAppReopen } from '../desktop-app-reopen-forwarding'

function backgroundProcess(input: { readonly isPackaged?: boolean } = {}) {
  const calls: string[] = []
  let reopen: (() => void) | undefined
  const host = {
    isPackaged: input.isPackaged ?? true,
    onActivate: vi.fn((listener: () => void) => {
      reopen = listener
      return () => undefined
    }),
    setActivationPolicy: vi.fn((policy: string) => {
      calls.push(`policy:${policy}`)
    }),
  }
  const launchDesktopApp = vi.fn(() => {
    calls.push('launch')
  })
  return { host, launchDesktopApp, calls, reopen: () => reopen?.() }
}

describe('forwardDesktopAppReopen', () => {
  it('leaves the Dock again and starts the desktop app when macOS reopens a background process', () => {
    const process = backgroundProcess()
    forwardDesktopAppReopen({ ...process, automation: false, platform: 'darwin' })

    process.reopen()

    expect(process.calls).toEqual(['policy:accessory', 'launch'])
  })

  it('starts the desktop app again on every reopen', () => {
    const process = backgroundProcess()
    forwardDesktopAppReopen({ ...process, automation: false, platform: 'darwin' })

    process.reopen()
    process.reopen()

    expect(process.launchDesktopApp).toHaveBeenCalledTimes(2)
  })

  it.each([
    { name: 'on Windows', platform: 'win32', isPackaged: true, automation: false },
    { name: 'on Linux', platform: 'linux', isPackaged: true, automation: false },
    { name: 'from a source checkout', platform: 'darwin', isPackaged: false, automation: false },
    { name: 'in an automated run', platform: 'darwin', isPackaged: true, automation: true },
  ] as const)('does not listen for reopens $name', ({ platform, isPackaged, automation }) => {
    const process = backgroundProcess({ isPackaged })
    forwardDesktopAppReopen({ ...process, automation, platform })

    expect(process.host.onActivate).not.toHaveBeenCalled()
  })
})
