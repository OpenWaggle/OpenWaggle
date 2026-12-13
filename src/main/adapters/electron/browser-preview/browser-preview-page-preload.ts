import { ipcRenderer } from 'electron'
import { paintBrowserPreviewControllerOverlay } from './browser-preview-controller-overlay-page'
import { rasterizeBrowserPreviewFaviconInPage } from './browser-preview-favicon-raster-page'
import {
  BROWSER_PREVIEW_PAGE_CONTROLLER_CHANNEL,
  BROWSER_PREVIEW_PAGE_FAVICON_RASTER_CHANNEL,
  BROWSER_PREVIEW_PAGE_FAVICON_RASTERED_CHANNEL,
  isBrowserPreviewControllerState,
  isBrowserPreviewFaviconRasterRequest,
} from './browser-preview-page-channel'

/**
 * The browser preview page's preload, a preload build entry of its own (electron.vite.config.ts)
 * that each preview's main frame loads by path. It runs in Electron's isolated world, exposes
 * nothing to the page, and does two things main asks for with data: paint the agent's pointer and
 * rasterize a favicon.
 */
ipcRenderer.on(BROWSER_PREVIEW_PAGE_CONTROLLER_CHANNEL, (_event, controller: unknown) => {
  if (isBrowserPreviewControllerState(controller)) {
    paintBrowserPreviewControllerOverlay(document, controller)
  }
})

ipcRenderer.on(BROWSER_PREVIEW_PAGE_FAVICON_RASTER_CHANNEL, (_event, request: unknown) => {
  if (!isBrowserPreviewFaviconRasterRequest(request)) return
  void rasterizeBrowserPreviewFaviconInPage(request).then((result) => {
    ipcRenderer.send(BROWSER_PREVIEW_PAGE_FAVICON_RASTERED_CHANNEL, result)
  })
})
