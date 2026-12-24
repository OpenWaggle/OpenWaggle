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

const LIGHT_LOCKUP = path.resolve(
  import.meta.dirname,
  '../../src/renderer/src/assets/openwaggle-lockup-light.png',
)

/**
 * The light Appearance's lockup (ADR 0105): the artwork with its "Open" lettering recoloured from
 * #e7e9ee to the light text colour #16181d, and "Waggle" kept bright amber, at 320 x 102 (3.6x its
 * 28px height) with a 256-colour palette, 8 KB, so `renderer.assets.bytes` stays within its budget.
 */
const LIGHT_LOCKUP_PIXELS_SHA256 =
  'a5b63100187f6bf7d78dc6ff7164197305330d58ea89d94645bd4cdc07fa4d1b'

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

  it('keeps the light variant at 320 x 102, with its decoded pixels pinned by hash', async () => {
    const { data, info } = await sharp(LIGHT_LOCKUP).raw().toBuffer({ resolveWithObject: true })

    expect({ width: info.width, height: info.height, channels: info.channels }).toEqual({
      width: 320,
      height: 102,
      channels: 4,
    })
    expect(createHash('sha256').update(data).digest('hex')).toBe(LIGHT_LOCKUP_PIXELS_SHA256)
  })
})
