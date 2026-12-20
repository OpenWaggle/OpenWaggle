import { createHash } from 'node:crypto'
import path from 'node:path'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'

const LOCKUP = path.resolve(
  import.meta.dirname,
  '../../src/renderer/src/assets/openwaggle-lockup.png',
)

/**
 * SHA-256 of the lockup's decoded RGBA, taken from the artwork before #511 part C re-encoded it
 * losslessly (no filtering, zlib level 9: 174,005 to 151,167 bytes) to keep `renderer.assets.bytes`
 * within its budget. A new artwork records its own hash here; a re-encode must leave it unchanged.
 */
const LOCKUP_PIXELS_SHA256 = '50310fb53d7eacf74b18e4086713c289976cc2e895dea7a3087e9cdeb7c929c7'

describe('the OpenWaggle lockup', () => {
  it('decodes to the same pixels as the artwork it was re-encoded from', async () => {
    const { data, info } = await sharp(LOCKUP).raw().toBuffer({ resolveWithObject: true })

    expect({ width: info.width, height: info.height, channels: info.channels }).toEqual({
      width: 1600,
      height: 512,
      channels: 4,
    })
    expect(createHash('sha256').update(data).digest('hex')).toBe(LOCKUP_PIXELS_SHA256)
  })
})
