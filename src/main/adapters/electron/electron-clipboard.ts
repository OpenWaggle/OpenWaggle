import { ClipboardItem, clipboard, nativeImage } from 'electron'
import type { ClipboardShape } from '../../ports/desktop-shell/clipboard'

const PNG_MIME_TYPE = 'image/png' as const

/**
 * Electron 44 rebuilt `clipboard` on the W3C Clipboard API: reads and writes are asynchronous and
 * images travel as MIME-typed `ClipboardItem` entries instead of `readImage`/`writeImage`.
 */
async function readClipboardImage() {
  const items = await clipboard.read()
  const pngItem = items.find((item) => item.types.includes(PNG_MIME_TYPE))
  if (pngItem) {
    const blob = await pngItem.getType(PNG_MIME_TYPE)
    const bytes = new Uint8Array(await blob.arrayBuffer())
    return bytes.byteLength === 0 ? null : { bytes, mimeType: PNG_MIME_TYPE }
  }
  for (const item of items) {
    const imageType = item.types.find((type) => type.startsWith('image/'))
    if (!imageType) continue
    const blob = await item.getType(imageType)
    if (!(blob instanceof Blob)) continue
    const image = nativeImage.createFromBuffer(Buffer.from(await blob.arrayBuffer()))
    if (!image.isEmpty()) return { bytes: new Uint8Array(image.toPNG()), mimeType: PNG_MIME_TYPE }
  }
  return null
}

export const electronClipboard: ClipboardShape = {
  readText: () => clipboard.readText(),
  readImage: readClipboardImage,
  writeText: (text) => clipboard.writeText(text),
  writeRichText: ({ text, html }) =>
    clipboard.write([new ClipboardItem({ 'text/plain': text, 'text/html': html })]),
  writeImage: async (encodedImage) => {
    const image = nativeImage.createFromBuffer(Buffer.from(encodedImage))
    if (image.isEmpty()) return 'undecodable'
    await clipboard.write([
      new ClipboardItem({
        [PNG_MIME_TYPE]: new Blob([new Uint8Array(image.toPNG())], { type: PNG_MIME_TYPE }),
      }),
    ])
    return 'written'
  },
}
