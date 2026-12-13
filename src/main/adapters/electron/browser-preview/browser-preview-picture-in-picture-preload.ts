import { ipcRenderer } from 'electron'
import {
  BROWSER_PREVIEW_PICTURE_IN_PICTURE_FRAME_CHANNEL,
  BROWSER_PREVIEW_PICTURE_IN_PICTURE_FRAME_DELIVERED_CHANNEL,
  BROWSER_PREVIEW_PICTURE_IN_PICTURE_FRAME_ELEMENT_ID,
  type BrowserPreviewPictureInPictureFrameDelivery,
  isBrowserPreviewPictureInPictureFrame,
} from './browser-preview-picture-in-picture-channel'

/**
 * The picture-in-picture viewer's preload, a preload build entry of its own (electron.vite.config.ts)
 * that the viewer window loads by path. The viewer document has no script; this isolated-world
 * preload shows each frame main sends as data and says whether the frame element was there.
 */
export function showBrowserPreviewPictureInPictureFrame(document: Document, frame: unknown) {
  if (!isBrowserPreviewPictureInPictureFrame(frame)) return null
  const image = document.getElementById(BROWSER_PREVIEW_PICTURE_IN_PICTURE_FRAME_ELEMENT_ID)
  const delivered = image instanceof HTMLImageElement
  if (delivered) image.src = frame.source
  return {
    sequence: frame.sequence,
    delivered,
  } satisfies BrowserPreviewPictureInPictureFrameDelivery
}

ipcRenderer.on(BROWSER_PREVIEW_PICTURE_IN_PICTURE_FRAME_CHANNEL, (_event, frame: unknown) => {
  const delivery = showBrowserPreviewPictureInPictureFrame(document, frame)
  if (delivery !== null) {
    ipcRenderer.send(BROWSER_PREVIEW_PICTURE_IN_PICTURE_FRAME_DELIVERED_CHANNEL, delivery)
  }
})
