import { describe, expect, it, vi } from 'vitest'

describe("Electron's API in this process", () => {
  it('is missing where Node runs the electron package, which is only a path', async () => {
    const { electronApiPresent } = await import('../electron-api-presence')

    expect(electronApiPresent()).toBe(false)
  })

  it('is present where a test mocks electron', async () => {
    vi.resetModules()
    vi.doMock('electron', () => ({ app: { getName: () => 'OpenWaggle' } }))
    const { electronApiPresent } = await import('../electron-api-presence')

    expect(electronApiPresent()).toBe(true)
    vi.doUnmock('electron')
  })
})
