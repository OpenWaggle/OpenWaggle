import type { PreparedAttachment } from './agent'

/** The attachment channels: the window relays each to the Session Host (ADR 0079). */
export interface IpcAttachmentInvokeChannelMap {
  'attachments:prepare': {
    args: [projectPath: string, paths: string[]]
    return: PreparedAttachment[]
  }
  /**
   * Prepares files for a Chat, which has no project (ADR 0076): any type, a type the reader
   * refuses as a `file` the agent gets only as its copy in the Chat folder.
   */
  'attachments:prepare-for-chat': {
    args: [paths: string[]]
    return: PreparedAttachment[]
  }
  'attachments:prepare-from-text': {
    /** `name`: the composer's label; the prompt file is named after it, and so is the attachment. */
    args: [text: string, operationId: string, name?: string]
    return: PreparedAttachment
  }
  /** A pasted image has no file on disk, so its bytes are the attachment (ADR 0068). */
  'attachments:prepare-image-from-bytes': {
    args: [bytes: Uint8Array, fileName: string, mimeType: string]
    return: PreparedAttachment
  }
  /**
   * Internal Host UI transport channel; not exposed through the preload API. The Session Host's
   * form of `attachments:prepare-image-from-bytes`: the bytes as base64, since the Host UI
   * transport carries JSON. `upload` completes an `attachments:upload-image-chunk` upload with this
   * last part, for an image larger than one Host call carries.
   */
  'attachments:prepare-image-from-base64': {
    args: [
      bytesBase64: string,
      fileName: string,
      mimeType: string,
      upload?: { readonly uploadId: string; readonly offset: number },
    ]
    return: PreparedAttachment
  }
  /**
   * Internal Host UI transport channel; not exposed through the preload API. Begins the upload of
   * a pasted image larger than one Host call, with its whole size, before any part is sent: the
   * Host refuses one its attachment quota cannot take.
   */
  'attachments:begin-image-upload': {
    args: [uploadId: string, totalBytes: number]
    return: undefined
  }
  /**
   * Internal Host UI transport channel; not exposed through the preload API. One part of a pasted
   * image larger than one Host call carries, as base64, at the offset the Host has received.
   */
  'attachments:upload-image-chunk': {
    args: [uploadId: string, offset: number, bytesBase64: string]
    return: { readonly receivedBytes: number }
  }
  'attachments:discard': {
    args: [attachment: PreparedAttachment]
    return: undefined
  }
}
