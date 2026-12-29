import { randomBytes } from 'node:crypto'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { boundedScreenshotPng, VISUALIZE_PREVIEW_IMAGE_LIMITS } from '../visualize-preview-images'

async function png(width: number, height: number, noise = false) {
  const channels = 3
  const pixels = noise
    ? randomBytes(width * height * channels)
    : Buffer.alloc(width * height * channels, 255)
  return (await sharp(pixels, { raw: { width, height, channels } }).png().toBuffer()).toString(
    'base64',
  )
}

async function sizeOf(base64: string) {
  const { width, height, format } = await sharp(Buffer.from(base64, 'base64')).metadata()
  return { width, height, format }
}

describe('the screenshots sent to the model', () => {
  it('stay as they are when small', async () => {
    const small = await png(736, 400)

    expect(await boundedScreenshotPng(small)).toBe(small)
  })

  it('are scaled down to fit when tall', async () => {
    const tall = await png(736, 6_000)

    const bounded = await boundedScreenshotPng(tall)

    const size = await sizeOf(bounded ?? '')
    expect(size.format).toBe('png')
    expect(size.height).toBeLessThanOrEqual(VISUALIZE_PREVIEW_IMAGE_LIMITS.maxHeight)
    expect(size.width).toBeLessThanOrEqual(VISUALIZE_PREVIEW_IMAGE_LIMITS.maxWidth)
  })

  it('are scaled down when wide', async () => {
    const bounded = await boundedScreenshotPng(await png(2_400, 500))

    expect((await sizeOf(bounded ?? '')).width).toBeLessThanOrEqual(
      VISUALIZE_PREVIEW_IMAGE_LIMITS.maxWidth,
    )
  })

  it('are recompressed when they fit but weigh too much', async () => {
    const heavy = await png(900, 900, true)
    expect(Buffer.from(heavy, 'base64').byteLength).toBeGreaterThan(
      VISUALIZE_PREVIEW_IMAGE_LIMITS.maxBytes,
    )

    const bounded = await boundedScreenshotPng(heavy)

    expect(bounded).not.toBeNull()
    expect(bounded).not.toBe(heavy)
  })

  it('are null when they are not an image', async () => {
    expect(await boundedScreenshotPng(Buffer.from('not a png').toString('base64'))).toBeNull()
  })
})
