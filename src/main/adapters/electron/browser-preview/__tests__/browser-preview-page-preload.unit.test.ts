// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'

const { ipcRenderer } = vi.hoisted(() => ({
  ipcRenderer: { on: vi.fn(), send: vi.fn() },
}))
vi.mock('electron', () => ({ ipcRenderer }))

const channels = await import('../browser-preview-page-channel')
await import('../browser-preview-page-preload')

// Read at import, before the per-test mock reset clears the preload's registrations.
const listeners = new Map(
  ipcRenderer.on.mock.calls.map(([channel, listener]) => [String(channel), listener]),
)

function listener(channel: string) {
  const registered = listeners.get(channel)
  if (typeof registered !== 'function') throw new Error(`No listener for ${channel}.`)
  return registered
}

const REQUEST = {
  requestId: 7,
  mime: 'image/png',
  bytes: new Uint8Array([1, 2, 3]),
  size: 32,
  x: 0,
  y: 0,
  width: 32,
  height: 32,
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('browser preview page preload', () => {
  it('paints the controller overlay from a controller state sent as data', () => {
    listener(channels.BROWSER_PREVIEW_PAGE_CONTROLLER_CHANNEL)({}, { kind: 'human' })

    expect(document.querySelector('[data-openwaggle-browser-controller]')).not.toBeNull()
  })

  it('rasterizes a favicon request with the page decoders and answers it', async () => {
    const close = vi.fn()
    const drawImage = vi.fn()
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => ({ close })),
    )
    vi.stubGlobal(
      'OffscreenCanvas',
      class {
        getContext() {
          return { drawImage }
        }
        async convertToBlob() {
          return new Blob([new Uint8Array([137, 80])], { type: 'image/png' })
        }
      },
    )

    listener(channels.BROWSER_PREVIEW_PAGE_FAVICON_RASTER_CHANNEL)({}, REQUEST)

    await vi.waitFor(() =>
      expect(ipcRenderer.send).toHaveBeenCalledWith(
        channels.BROWSER_PREVIEW_PAGE_FAVICON_RASTERED_CHANNEL,
        { requestId: 7, dataUrl: `data:image/png;base64,${btoa('\x89P')}` },
      ),
    )
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 32, 32)
    expect(close).toHaveBeenCalledOnce()
  })

  it.each([['an image the page cannot decode', () => Promise.reject(new Error('undecodable'))]])(
    'answers null for %s',
    async (_name, decode) => {
      vi.stubGlobal('createImageBitmap', vi.fn(decode))

      listener(channels.BROWSER_PREVIEW_PAGE_FAVICON_RASTER_CHANNEL)({}, REQUEST)

      await vi.waitFor(() =>
        expect(ipcRenderer.send).toHaveBeenCalledWith(
          channels.BROWSER_PREVIEW_PAGE_FAVICON_RASTERED_CHANNEL,
          { requestId: 7, dataUrl: null },
        ),
      )
    },
  )

  it('ignores a message that is not a raster request', () => {
    listener(channels.BROWSER_PREVIEW_PAGE_FAVICON_RASTER_CHANNEL)({}, { requestId: 'x' })

    expect(ipcRenderer.send).not.toHaveBeenCalled()
  })
})
