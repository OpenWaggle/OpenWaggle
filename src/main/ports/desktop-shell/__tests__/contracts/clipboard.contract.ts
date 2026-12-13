import { expect } from 'vitest'
import { definePortContract } from './port-contract'
import type { ClipboardShape } from '../../clipboard'

export interface ClipboardContractHarness {
  readonly subject: ClipboardShape
  /** A small image in an encoding the port accepts (PNG). */
  readonly encodedImage: Uint8Array
  /** Whether the system clipboard now holds an image. */
  readonly holdsImage: () => boolean
  /** The HTML the system clipboard holds, or null when it holds none. */
  readonly heldHtml: () => string | null
}

export const clipboardContract = definePortContract<ClipboardContractHarness>('Clipboard', {
  'reads back the text it wrote': async ({ subject }) => {
    await subject.writeText('copied from OpenWaggle')
    expect(await subject.readText()).toBe('copied from OpenWaggle')
  },

  'writes rich text as HTML, with its plain text for plain-text destinations': async ({
    subject,
    heldHtml,
  }) => {
    await subject.writeRichText({ text: 'Gate: pass', html: '<p><strong>Gate</strong>: pass</p>' })
    expect(await subject.readText()).toBe('Gate: pass')
    expect(heldHtml()).toBe('<p><strong>Gate</strong>: pass</p>')
  },

  'reads back the image it wrote, and answers null when it holds none': async ({
    subject,
    encodedImage,
    holdsImage,
  }) => {
    expect(await subject.readImage()).toBeNull()
    await subject.writeImage(encodedImage)
    expect(holdsImage()).toBe(true)
    const read = await subject.readImage()
    expect(read?.mimeType).toBe('image/png')
    expect(read?.bytes.byteLength).toBeGreaterThan(0)
  },

  'writes a decodable image and leaves the clipboard alone for bytes it cannot decode': async ({
    subject,
    encodedImage,
    holdsImage,
  }) => {
    expect(await subject.writeImage(Uint8Array.from([1, 2, 3]))).toBe('undecodable')
    expect(holdsImage()).toBe(false)
    expect(await subject.writeImage(encodedImage)).toBe('written')
    expect(holdsImage()).toBe(true)
  },
})
