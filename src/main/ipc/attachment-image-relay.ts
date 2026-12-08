import { randomUUID } from 'node:crypto'
import { ATTACHMENT_IMAGE_UPLOAD_CHUNK_BYTES } from '@shared/types/host-ui-machine-channels/attachments'
import { GuiSessionCommandNotAttachedError } from '../application/gui-session-command'
import { invokeConfiguredHostUiRaw } from '../application/gui-session-command-router'

const PREPARE_IMAGE_CHANNEL = 'attachments:prepare-image-from-base64'
const BEGIN_IMAGE_UPLOAD_CHANNEL = 'attachments:begin-image-upload'
const UPLOAD_IMAGE_CHUNK_CHANNEL = 'attachments:upload-image-chunk'

function base64Of(bytes: Uint8Array) {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64')
}

async function invokeHost(
  channel:
    | typeof PREPARE_IMAGE_CHANNEL
    | typeof BEGIN_IMAGE_UPLOAD_CHANNEL
    | typeof UPLOAD_IMAGE_CHUNK_CHANNEL,
  args: readonly unknown[],
) {
  const remote = await invokeConfiguredHostUiRaw(channel, args)
  if (!remote.handled) throw new GuiSessionCommandNotAttachedError()
  return remote.result
}

/**
 * Sends a pasted image to the Session Host, which writes and prepares its copy (ADR 0079). An
 * image up to 100 MiB is more than one Host call carries, so a larger one goes in parts of
 * `ATTACHMENT_IMAGE_UPLOAD_CHUNK_BYTES`, one after another, once the Host accepted its size, and the
 * last part completes it.
 */
export async function relayPastedImageToHost(
  bytes: Uint8Array,
  fileName: unknown,
  mimeType: unknown,
) {
  if (bytes.byteLength <= ATTACHMENT_IMAGE_UPLOAD_CHUNK_BYTES) {
    return invokeHost(PREPARE_IMAGE_CHANNEL, [base64Of(bytes), fileName, mimeType])
  }
  const uploadId = randomUUID()
  // The Host refuses an image its attachment quota cannot take before any part is sent.
  await invokeHost(BEGIN_IMAGE_UPLOAD_CHANNEL, [uploadId, bytes.byteLength])
  let offset = 0
  while (bytes.byteLength - offset > ATTACHMENT_IMAGE_UPLOAD_CHUNK_BYTES) {
    const part = bytes.subarray(offset, offset + ATTACHMENT_IMAGE_UPLOAD_CHUNK_BYTES)
    await invokeHost(UPLOAD_IMAGE_CHUNK_CHANNEL, [uploadId, offset, base64Of(part)])
    offset += part.byteLength
  }
  return invokeHost(PREPARE_IMAGE_CHANNEL, [
    base64Of(bytes.subarray(offset)),
    fileName,
    mimeType,
    { uploadId, offset },
  ])
}
