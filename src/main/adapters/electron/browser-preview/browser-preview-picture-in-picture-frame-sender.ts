import { platformPath } from '../../../platform/platform-services'
import type { WebContents } from 'electron'
import {
  BROWSER_PREVIEW_PICTURE_IN_PICTURE_PRELOAD_FILE_NAME,
  BROWSER_PREVIEW_PICTURE_IN_PICTURE_FRAME_CHANNEL,
  BROWSER_PREVIEW_PICTURE_IN_PICTURE_FRAME_DELIVERED_CHANNEL,
  type BrowserPreviewPictureInPictureFrame,
  isBrowserPreviewPictureInPictureFrameDelivery,
} from './browser-preview-picture-in-picture-channel'

/** The viewer's preload, which the preload build emits beside the app's (`out/preload`). */
export function browserPreviewPictureInPicturePreloadPath() {
  return platformPath().join(
    __dirname,
    '../preload',
    BROWSER_PREVIEW_PICTURE_IN_PICTURE_PRELOAD_FILE_NAME,
  )
}

interface PendingFrameDelivery {
  readonly sequence: number
  readonly resolve: (delivered: boolean) => void
}

/**
 * Sends JPEG frames to the picture-in-picture viewer's preload as data and matches each answer to
 * its frame. Only the viewer's own contents can answer: `webContents.ipc` hears no other sender.
 */
export class BrowserPreviewPictureInPictureFrameSender {
  private readonly contents: WebContents
  private sequence = 0
  private pending: PendingFrameDelivery | null = null

  constructor(contents: WebContents) {
    this.contents = contents
    contents.ipc.on(BROWSER_PREVIEW_PICTURE_IN_PICTURE_FRAME_DELIVERED_CHANNEL, (_event, reply) => {
      this.answer(reply)
    })
  }

  /** Resolves with whether the viewer showed this frame; a frame it never answers stays pending. */
  send(frame: Buffer) {
    this.sequence += 1
    const message = {
      sequence: this.sequence,
      source: `data:image/jpeg;base64,${frame.toString('base64')}`,
    } satisfies BrowserPreviewPictureInPictureFrame
    const delivered = new Promise<boolean>((resolve) => {
      this.pending = { sequence: message.sequence, resolve }
    })
    this.contents.send(BROWSER_PREVIEW_PICTURE_IN_PICTURE_FRAME_CHANNEL, message)
    return delivered
  }

  cancel() {
    this.pending = null
  }

  private answer(reply: unknown) {
    const pending = this.pending
    if (!isBrowserPreviewPictureInPictureFrameDelivery(reply)) return
    if (pending?.sequence !== reply.sequence) return
    this.pending = null
    pending.resolve(reply.delivered)
  }
}
