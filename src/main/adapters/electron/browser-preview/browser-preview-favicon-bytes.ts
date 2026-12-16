/**
 * Reads fixed-width integers and short ASCII tags out of an image's bytes. A read past the end
 * throws a `RangeError`, as `DataView` does, and the capture treats that as no icon.
 */
const UINT16_BYTES = 2
const TWO_BYTE_SHIFT = 16

function view(bytes: Uint8Array) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
}

export function readUint16LE(bytes: Uint8Array, offset: number) {
  return view(bytes).getUint16(offset, true)
}

export function readUint16BE(bytes: Uint8Array, offset: number) {
  return view(bytes).getUint16(offset, false)
}

export function readUint24LE(bytes: Uint8Array, offset: number) {
  const data = view(bytes)
  return data.getUint16(offset, true) + (data.getUint8(offset + UINT16_BYTES) << TWO_BYTE_SHIFT)
}

export function readUint32LE(bytes: Uint8Array, offset: number) {
  return view(bytes).getUint32(offset, true)
}

export function readUint32BE(bytes: Uint8Array, offset: number) {
  return view(bytes).getUint32(offset, false)
}

export function readInt32LE(bytes: Uint8Array, offset: number) {
  return view(bytes).getInt32(offset, true)
}

export function bytesEqual(left: Uint8Array, right: Uint8Array) {
  return left.byteLength === right.byteLength && left.every((byte, index) => byte === right[index])
}

/** The bytes from `start` to `end` as text, one character per byte. */
export function asciiText(bytes: Uint8Array, start: number, end: number) {
  return String.fromCharCode(...bytes.subarray(start, end))
}

/** The bytes of `chunks` laid end to end. */
export function concatBytes(chunks: readonly Uint8Array[], byteLength: number) {
  const output = new Uint8Array(byteLength)
  let offset = 0
  for (const chunk of chunks) {
    output.set(chunk, offset)
    offset += chunk.byteLength
  }
  return output
}
