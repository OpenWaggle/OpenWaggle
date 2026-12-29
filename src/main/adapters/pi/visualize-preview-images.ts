import { loadSharp } from '../sharp-module'

/** A screenshot sent to the model stays within this many pixels, so a tall page costs bounded tokens. */
export const VISUALIZE_PREVIEW_IMAGE_LIMITS = {
  maxWidth: 1_000,
  maxHeight: 1_600,
  /** A PNG at most this large is sent as it is. */
  maxBytes: 300 * 1024,
  /** Palette PNG at maximum zlib effort: screenshots are flat color. */
  compressionLevel: 9,
} as const

/**
 * The screenshot as a PNG the model can take: as it is when it is small, otherwise scaled down to
 * fit the limits. Null when it cannot be decoded.
 */
export async function boundedScreenshotPng(base64: string) {
  const bytes = Buffer.from(base64, 'base64')
  try {
    const sharp = await loadSharp()
    const image = sharp(bytes, { animated: false })
    const { width, height } = await image.metadata()
    const fits =
      width !== undefined &&
      height !== undefined &&
      width <= VISUALIZE_PREVIEW_IMAGE_LIMITS.maxWidth &&
      height <= VISUALIZE_PREVIEW_IMAGE_LIMITS.maxHeight
    if (fits && bytes.byteLength <= VISUALIZE_PREVIEW_IMAGE_LIMITS.maxBytes) return base64
    const scaled = await image
      .resize({
        width: VISUALIZE_PREVIEW_IMAGE_LIMITS.maxWidth,
        height: VISUALIZE_PREVIEW_IMAGE_LIMITS.maxHeight,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .png({ compressionLevel: VISUALIZE_PREVIEW_IMAGE_LIMITS.compressionLevel, palette: true })
      .toBuffer()
    return scaled.toString('base64')
  } catch {
    return null
  }
}
