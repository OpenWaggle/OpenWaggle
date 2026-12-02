import { EventEmitter } from 'node:events'
import { vi } from 'vitest'
import {
  BROWSER_PREVIEW_PAGE_FAVICON_RASTER_CHANNEL,
  BROWSER_PREVIEW_PAGE_FAVICON_RASTERED_CHANNEL,
  isBrowserPreviewFaviconRasterRequest,
} from '../browser-preview-page-channel'

/**
 * Stands in for a preview page's preload behind `webContents.send` and `webContents.ipc`: it
 * answers each favicon raster request with `rasterAnswer()`, which may throw like a gone renderer.
 */
export function createFakePreviewPagePreload() {
  const ipc = new EventEmitter()
  const rasterAnswer = vi.fn<() => string | null>(() => null)
  const send = vi.fn((channel: string, payload: unknown) => {
    if (channel !== BROWSER_PREVIEW_PAGE_FAVICON_RASTER_CHANNEL) return
    if (!isBrowserPreviewFaviconRasterRequest(payload)) return
    const dataUrl = rasterAnswer()
    queueMicrotask(() =>
      ipc.emit(
        BROWSER_PREVIEW_PAGE_FAVICON_RASTERED_CHANNEL,
        {},
        {
          requestId: payload.requestId,
          dataUrl,
        },
      ),
    )
  })
  return { ipc, send, rasterAnswer }
}
