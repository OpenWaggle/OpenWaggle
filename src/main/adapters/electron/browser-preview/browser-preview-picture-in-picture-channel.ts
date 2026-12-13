/**
 * The picture-in-picture viewer's contract between the main process and its preload
 * (`browser-preview-picture-in-picture-preload.ts`). Main sends each frame as data on
 * `FRAME_CHANNEL`; the preload shows it and answers on `FRAME_DELIVERED_CHANNEL`. The preload is
 * its own preload build entry, so this module imports nothing.
 */
export const BROWSER_PREVIEW_PICTURE_IN_PICTURE_FRAME_CHANNEL = 'browser-preview-pip:frame'
export const BROWSER_PREVIEW_PICTURE_IN_PICTURE_FRAME_DELIVERED_CHANNEL =
  'browser-preview-pip:frame-delivered'
export const BROWSER_PREVIEW_PICTURE_IN_PICTURE_FRAME_ELEMENT_ID = 'openwaggle-preview-frame'
/** The preload's file name in `out/preload`, beside the app's own preload. */
export const BROWSER_PREVIEW_PICTURE_IN_PICTURE_PRELOAD_FILE_NAME =
  'browser-preview-picture-in-picture.js'

export interface BrowserPreviewPictureInPictureFrame {
  readonly sequence: number
  /** A `data:image/jpeg;base64,` URL; the viewer's CSP allows only `data:` images. */
  readonly source: string
}

export interface BrowserPreviewPictureInPictureFrameDelivery {
  readonly sequence: number
  readonly delivered: boolean
}

export function isBrowserPreviewPictureInPictureFrame(
  value: unknown,
): value is BrowserPreviewPictureInPictureFrame {
  return (
    typeof value === 'object' &&
    value !== null &&
    'sequence' in value &&
    typeof value.sequence === 'number' &&
    'source' in value &&
    typeof value.source === 'string' &&
    value.source.startsWith('data:image/jpeg;base64,')
  )
}

export function isBrowserPreviewPictureInPictureFrameDelivery(
  value: unknown,
): value is BrowserPreviewPictureInPictureFrameDelivery {
  return (
    typeof value === 'object' &&
    value !== null &&
    'sequence' in value &&
    typeof value.sequence === 'number' &&
    'delivered' in value &&
    typeof value.delivered === 'boolean'
  )
}
