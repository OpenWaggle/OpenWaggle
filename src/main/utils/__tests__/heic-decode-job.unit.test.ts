import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  HEIC_DECODE_FAILED,
  heicDecodeReply,
  isHeicDecodeJob,
  resolveHeicDecoderFiles,
} from '../heic-decode-job'

const FILES = {
  decoder: '/app/node_modules/heic-decode/lib.js',
  libheif: '/app/node_modules/libheif-js/libheif-wasm/libheif.js',
  wasm: '/app/node_modules/libheif-js/libheif-wasm/libheif.wasm',
}

describe('the HEIC decode job', () => {
  it('accepts the job the decode sends', () => {
    expect(isHeicDecodeJob({ bytes: new Uint8Array([1]), files: FILES, maxPixels: 64 })).toBe(true)
    expect(isHeicDecodeJob({ bytes: Buffer.from([1]), files: FILES, maxPixels: 64 })).toBe(true)
  })

  it.each([
    ['null', null],
    ['bytes that are not bytes', { bytes: [1, 2], files: FILES, maxPixels: 64 }],
    ['no pixel limit', { bytes: new Uint8Array([1]), files: FILES }],
    ['a pixel limit of zero', { bytes: new Uint8Array([1]), files: FILES, maxPixels: 0 }],
    ['a fractional pixel limit', { bytes: new Uint8Array([1]), files: FILES, maxPixels: 1.5 }],
    ['no files', { bytes: new Uint8Array([1]) }],
    ['an empty wasm path', { bytes: new Uint8Array([1]), files: { ...FILES, wasm: '' } }],
    [
      'no libheif loader',
      { bytes: new Uint8Array([1]), files: { decoder: FILES.decoder, wasm: FILES.wasm } },
    ],
    [
      'a decoder path that is not text',
      { bytes: new Uint8Array([1]), files: { ...FILES, decoder: 1 } },
    ],
  ])('refuses %s', (_case, value) => {
    expect(isHeicDecodeJob(value)).toBe(false)
  })

  // libheif-js is not hoisted by the isolated linker, so it resolves from heic-decode.
  it("resolves heic-decode's decoder and libheif's plain loader and separate wasm", () => {
    const files = resolveHeicDecoderFiles(__filename)

    expect(files.decoder.endsWith(path.join('heic-decode', 'lib.js'))).toBe(true)
    expect(files.libheif.endsWith(path.join('libheif-js', 'libheif-wasm', 'libheif.js'))).toBe(true)
    expect(files.wasm.endsWith(path.join('libheif-js', 'libheif-wasm', 'libheif.wasm'))).toBe(true)
    for (const file of Object.values(files)) expect(fs.existsSync(file)).toBe(true)
  })
})

describe('the HEIC decode reply', () => {
  it('reads the pixels', () => {
    const data = new Uint8ClampedArray(4)

    expect(heicDecodeReply({ ok: true, data, width: 1, height: 1 })).toEqual({
      ok: true,
      data,
      width: 1,
      height: 1,
    })
  })

  it('refuses pixels whose dimensions are not whole numbers or do not match the bytes', () => {
    const data = new Uint8ClampedArray(4)
    for (const [width, height] of [
      [1.5, 1],
      [Number.NaN, 1],
      [-1, -1],
      [2, 1],
    ]) {
      expect(heicDecodeReply({ ok: true, data, width, height }), `${width}x${height}`).toBe(
        undefined,
      )
    }
    // An empty image is a reply; the caller reports that it has no pixels.
    expect(
      heicDecodeReply({ ok: true, data: new Uint8ClampedArray(0), width: 0, height: 0 }),
    ).toMatchObject({ ok: true, width: 0, height: 0 })
  })

  it('reads a failure, with a reason when the worker gave none', () => {
    expect(heicDecodeReply({ ok: false, error: 'input buffer is not a HEIC image' })).toEqual({
      ok: false,
      error: 'input buffer is not a HEIC image',
    })
    expect(heicDecodeReply({ ok: false })).toEqual({ ok: false, error: HEIC_DECODE_FAILED })
  })

  it.each([
    ['null', null],
    ['no outcome', { data: new Uint8ClampedArray(4), width: 1, height: 1 }],
    ['pixels that are not RGBA bytes', { ok: true, data: new Uint8Array(4), width: 1, height: 1 }],
    ['no height', { ok: true, data: new Uint8ClampedArray(4), width: 1 }],
  ])('refuses %s', (_case, value) => {
    expect(heicDecodeReply(value)).toBeUndefined()
  })
})
