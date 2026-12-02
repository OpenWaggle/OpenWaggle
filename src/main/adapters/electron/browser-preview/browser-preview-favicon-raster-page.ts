import type {
  BrowserPreviewFaviconRasterRequest,
  BrowserPreviewFaviconRasterResult,
} from './browser-preview-page-channel'

/**
 * Draws a favicon's bytes centred in a square PNG with the page's own image decoders, from the
 * browser preview page preload. Any decode or draw failure answers null.
 */
export async function rasterizeBrowserPreviewFaviconInPage(
  request: BrowserPreviewFaviconRasterRequest,
) {
  const answer = (dataUrl: string | null) =>
    ({ requestId: request.requestId, dataUrl }) satisfies BrowserPreviewFaviconRasterResult
  try {
    const bitmap = await createImageBitmap(new Blob([request.bytes], { type: request.mime }), {
      resizeWidth: request.width,
      resizeHeight: request.height,
      resizeQuality: 'high',
    })
    try {
      const canvas = new OffscreenCanvas(request.size, request.size)
      const context = canvas.getContext('2d')
      if (!context) return answer(null)
      context.drawImage(bitmap, request.x, request.y, request.width, request.height)
      const png = new Uint8Array(
        await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer(),
      )
      let binary = ''
      for (const byte of png) binary += String.fromCharCode(byte)
      return answer(`data:image/png;base64,${btoa(binary)}`)
    } finally {
      bitmap.close()
    }
  } catch {
    return answer(null)
  }
}
