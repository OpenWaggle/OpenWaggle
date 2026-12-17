import * as Bytes from './browser-preview-favicon-bytes'
import {
  DIB_FORMAT,
  GIF_FORMAT,
  ICO_FORMAT,
  JPEG_FORMAT,
  MAX_FAVICON_SOURCE_PIXELS,
  PNG_FORMAT,
  PNG_SIGNATURE,
  WEBP_FORMAT,
} from './browser-preview-favicon-format-constants'
import {
  type BrowserPreviewImageDimensions,
  safeBrowserPreviewImageDimensions,
} from './browser-preview-favicon-image'

export type { BrowserPreviewImageDimensions } from './browser-preview-favicon-image'

function pngDimensions(buffer: Uint8Array) {
  if (
    buffer.byteLength < PNG_FORMAT.MIN_BYTES ||
    !Bytes.bytesEqual(buffer.subarray(0, PNG_SIGNATURE.length), PNG_SIGNATURE)
  ) {
    return null
  }
  return {
    width: Bytes.readUint32BE(buffer, PNG_FORMAT.WIDTH_OFFSET),
    height: Bytes.readUint32BE(buffer, PNG_FORMAT.HEIGHT_OFFSET),
  }
}

function skipGifBlocks(buffer: Uint8Array, offset: number) {
  let cursor = offset
  while (cursor < buffer.byteLength) {
    const length = buffer[cursor]
    if (length === undefined) return null
    cursor += 1
    if (length === 0) return cursor
    if (cursor + length > buffer.byteLength) return null
    cursor += length
  }
  return null
}

function gifColorTableBytes(packed: number) {
  if ((packed & GIF_FORMAT.COLOR_TABLE_FLAG) === 0) return 0
  return (
    GIF_FORMAT.COLOR_BYTES * GIF_FORMAT.POWER_BASE ** ((packed & GIF_FORMAT.COLOR_TABLE_MASK) + 1)
  )
}

function readGifFrame(buffer: Uint8Array, cursor: number) {
  if (cursor + GIF_FORMAT.FRAME_BYTES > buffer.byteLength) return null
  const width = Bytes.readUint16LE(buffer, cursor + GIF_FORMAT.FRAME_WIDTH_OFFSET)
  const height = Bytes.readUint16LE(buffer, cursor + GIF_FORMAT.FRAME_HEIGHT_OFFSET)
  let dataOffset = cursor + GIF_FORMAT.FRAME_BYTES
  dataOffset += gifColorTableBytes(buffer[cursor + GIF_FORMAT.FRAME_PACKED_OFFSET] ?? 0)
  const codeSize = buffer[dataOffset]
  if (
    width === 0 ||
    height === 0 ||
    codeSize === undefined ||
    codeSize < GIF_FORMAT.MIN_CODE_SIZE ||
    codeSize > GIF_FORMAT.MAX_CODE_SIZE
  ) {
    return null
  }
  const next = skipGifBlocks(buffer, dataOffset + 1)
  if (next === null) return null
  return {
    left: Bytes.readUint16LE(buffer, cursor + GIF_FORMAT.LEFT_OFFSET),
    top: Bytes.readUint16LE(buffer, cursor + GIF_FORMAT.TOP_OFFSET),
    width,
    height,
    next,
  }
}

function gifDimensions(buffer: Uint8Array) {
  if (
    buffer.byteLength < GIF_FORMAT.HEADER_BYTES ||
    !/^GIF8[79]a$/u.test(Bytes.asciiText(buffer, 0, GIF_FORMAT.SIGNATURE_BYTES))
  ) {
    return null
  }
  let dimensions = {
    width: Bytes.readUint16LE(buffer, GIF_FORMAT.WIDTH_OFFSET),
    height: Bytes.readUint16LE(buffer, GIF_FORMAT.HEIGHT_OFFSET),
  }
  if (!safeBrowserPreviewImageDimensions(dimensions)) return null
  let cursor = GIF_FORMAT.HEADER_BYTES + gifColorTableBytes(buffer[GIF_FORMAT.PACKED_OFFSET] ?? 0)
  let framePixels = 0
  let frames = 0
  while (cursor < buffer.byteLength) {
    const marker = buffer[cursor]
    if (marker === GIF_FORMAT.TRAILER) return frames > 0 ? dimensions : null
    if (marker === GIF_FORMAT.IMAGE) {
      const frame = readGifFrame(buffer, cursor)
      if (frame === null) return null
      framePixels += frame.width * frame.height
      dimensions = {
        width: Math.max(dimensions.width, frame.left + frame.width),
        height: Math.max(dimensions.height, frame.top + frame.height),
      }
      if (
        framePixels > MAX_FAVICON_SOURCE_PIXELS ||
        !safeBrowserPreviewImageDimensions(dimensions)
      ) {
        return null
      }
      cursor = frame.next
      frames += 1
      continue
    }
    if (marker !== GIF_FORMAT.EXTENSION) return null
    const next = skipGifBlocks(buffer, cursor + GIF_FORMAT.MIN_CODE_SIZE)
    if (next === null) return null
    cursor = next
  }
  return null
}

function nextJpegMarker(buffer: Uint8Array, offset: number) {
  let cursor = offset
  while (cursor < buffer.byteLength) {
    if (buffer[cursor] !== JPEG_FORMAT.START_PREFIX) {
      cursor += 1
      continue
    }
    while (buffer[cursor] === JPEG_FORMAT.START_PREFIX) cursor += 1
    const marker = buffer[cursor]
    return marker === undefined ? null : { marker, next: cursor + 1 }
  }
  return null
}

function hasJpegHeader(buffer: Uint8Array) {
  return (
    buffer.byteLength >= JPEG_FORMAT.MIN_BYTES &&
    buffer[0] === JPEG_FORMAT.START_PREFIX &&
    buffer[1] === JPEG_FORMAT.START_IMAGE
  )
}

function endsJpegImage(marker: number) {
  return marker === JPEG_FORMAT.END_IMAGE || marker === JPEG_FORMAT.START_SCAN
}

function isStandaloneJpegMarker(marker: number) {
  return (
    marker === JPEG_FORMAT.TEMPORARY ||
    (marker >= JPEG_FORMAT.RESTART_MIN && marker <= JPEG_FORMAT.RESTART_MAX)
  )
}

function jpegFrameDimensions(buffer: Uint8Array, cursor: number, length: number) {
  if (length < JPEG_FORMAT.FRAME_MIN_LENGTH) return null
  return {
    width: Bytes.readUint16BE(buffer, cursor + JPEG_FORMAT.WIDTH_OFFSET),
    height: Bytes.readUint16BE(buffer, cursor + JPEG_FORMAT.HEIGHT_OFFSET),
  }
}

function jpegDimensions(buffer: Uint8Array) {
  if (!hasJpegHeader(buffer)) return null
  let cursor = JPEG_FORMAT.TEMPORARY + 1
  let dimensions: BrowserPreviewImageDimensions | null = null
  while (cursor < buffer.byteLength) {
    const found = nextJpegMarker(buffer, cursor)
    if (found === null) break
    cursor = found.next
    const { marker } = found
    if (endsJpegImage(marker)) break
    if (isStandaloneJpegMarker(marker)) continue
    if (cursor + 1 >= buffer.byteLength) return null
    const length = Bytes.readUint16BE(buffer, cursor)
    if (length < JPEG_FORMAT.TEMPORARY + 1 || cursor + length > buffer.byteLength) return null
    if (JPEG_FORMAT.FRAME_MARKERS.has(marker)) {
      if (dimensions !== null) return null
      dimensions = jpegFrameDimensions(buffer, cursor, length)
      if (dimensions === null) return null
    }
    cursor += length
  }
  return safeBrowserPreviewImageDimensions(dimensions) ? dimensions : null
}

function webpDimensions(buffer: Uint8Array) {
  if (
    buffer.byteLength < WEBP_FORMAT.MIN_BYTES ||
    Bytes.asciiText(buffer, 0, WEBP_FORMAT.RIFF_END) !== 'RIFF' ||
    Bytes.asciiText(buffer, WEBP_FORMAT.WEBP_START, WEBP_FORMAT.WEBP_END) !== 'WEBP'
  ) {
    return null
  }
  const kind = Bytes.asciiText(buffer, WEBP_FORMAT.KIND_START, WEBP_FORMAT.KIND_END)
  if (kind === 'VP8X') {
    return {
      width: 1 + Bytes.readUint24LE(buffer, WEBP_FORMAT.VP8X_WIDTH_OFFSET),
      height: 1 + Bytes.readUint24LE(buffer, WEBP_FORMAT.VP8X_HEIGHT_OFFSET),
    }
  }
  if (
    kind === 'VP8 ' &&
    Bytes.bytesEqual(
      buffer.subarray(WEBP_FORMAT.VP8_SIGNATURE_START, WEBP_FORMAT.VP8_SIGNATURE_END),
      WEBP_FORMAT.VP8_SIGNATURE,
    )
  ) {
    return {
      width:
        Bytes.readUint16LE(buffer, WEBP_FORMAT.VP8_WIDTH_OFFSET) & WEBP_FORMAT.VP8_DIMENSION_MASK,
      height:
        Bytes.readUint16LE(buffer, WEBP_FORMAT.VP8_HEIGHT_OFFSET) & WEBP_FORMAT.VP8_DIMENSION_MASK,
    }
  }
  if (kind === 'VP8L' && buffer[WEBP_FORMAT.VP8L_SIGNATURE_OFFSET] === WEBP_FORMAT.VP8L_SIGNATURE) {
    const byteTwo = buffer[WEBP_FORMAT.VP8L_BYTE_TWO] ?? 0
    return {
      width:
        1 +
        (buffer[WEBP_FORMAT.VP8L_BYTE_ONE] ?? 0) +
        ((byteTwo & WEBP_FORMAT.VP8L_WIDTH_MASK) << WEBP_FORMAT.VP8L_WIDTH_SHIFT),
      height:
        1 +
        (byteTwo >> WEBP_FORMAT.VP8L_HEIGHT_LOW_SHIFT) +
        ((buffer[WEBP_FORMAT.VP8L_BYTE_THREE] ?? 0) << WEBP_FORMAT.VP8L_HEIGHT_MID_SHIFT) +
        (((buffer[WEBP_FORMAT.VP8L_BYTE_FOUR] ?? 0) & WEBP_FORMAT.VP8L_HEIGHT_MASK) <<
          WEBP_FORMAT.VP8L_HEIGHT_HIGH_SHIFT),
    }
  }
  return null
}

function dibDimensions(buffer: Uint8Array) {
  if (buffer.byteLength < DIB_FORMAT.CORE_HEADER_BYTES) return null
  const headerSize = Bytes.readUint32LE(buffer, 0)
  if (headerSize === DIB_FORMAT.CORE_HEADER_BYTES) {
    return {
      width: Bytes.readUint16LE(buffer, DIB_FORMAT.WIDTH_OFFSET),
      height: Bytes.readUint16LE(buffer, DIB_FORMAT.CORE_HEIGHT_OFFSET),
    }
  }
  if (headerSize < DIB_FORMAT.INFO_HEADER_BYTES) return null
  return {
    width: Math.abs(Bytes.readInt32LE(buffer, DIB_FORMAT.WIDTH_OFFSET)),
    height: Math.abs(Bytes.readInt32LE(buffer, DIB_FORMAT.HEIGHT_OFFSET)),
  }
}

function icoEntryDimension(value: number | undefined) {
  return value === 0 ? ICO_FORMAT.FULL_DIMENSION : (value ?? 0)
}

function readIcoEntry(buffer: Uint8Array, count: number, index: number) {
  const offset = ICO_FORMAT.DIRECTORY_OFFSET + index * ICO_FORMAT.ENTRY_BYTES
  const byteLength = Bytes.readUint32LE(buffer, offset + ICO_FORMAT.BYTE_LENGTH_OFFSET)
  const imageOffset = Bytes.readUint32LE(buffer, offset + ICO_FORMAT.IMAGE_OFFSET_OFFSET)
  const directoryEnd = ICO_FORMAT.DIRECTORY_OFFSET + count * ICO_FORMAT.ENTRY_BYTES
  if (
    byteLength === 0 ||
    imageOffset < directoryEnd ||
    imageOffset > buffer.length ||
    byteLength > buffer.length - imageOffset
  ) {
    return null
  }
  const embedded = buffer.subarray(imageOffset, imageOffset + byteLength)
  if (!safeBrowserPreviewImageDimensions(pngDimensions(embedded) ?? dibDimensions(embedded))) {
    return null
  }
  return {
    width: icoEntryDimension(buffer[offset]),
    height: icoEntryDimension(buffer[offset + 1]),
  }
}

function icoDimensions(buffer: Uint8Array) {
  if (buffer.byteLength < ICO_FORMAT.MIN_BYTES || Bytes.readUint16LE(buffer, 0) !== 0) return null
  const kind = Bytes.readUint16LE(buffer, ICO_FORMAT.KIND_OFFSET)
  const count = Bytes.readUint16LE(buffer, ICO_FORMAT.COUNT_OFFSET)
  const directoryEnd = ICO_FORMAT.DIRECTORY_OFFSET + count * ICO_FORMAT.ENTRY_BYTES
  if (
    (kind !== ICO_FORMAT.ICON_KIND && kind !== ICO_FORMAT.CURSOR_KIND) ||
    count === 0 ||
    count > ICO_FORMAT.MAX_ENTRIES ||
    directoryEnd > buffer.length
  ) {
    return null
  }
  let dimensions = { width: 0, height: 0 }
  for (let index = 0; index < count; index += 1) {
    const entry = readIcoEntry(buffer, count, index)
    if (entry === null) return null
    dimensions = {
      width: Math.max(dimensions.width, entry.width),
      height: Math.max(dimensions.height, entry.height),
    }
    if (!safeBrowserPreviewImageDimensions(dimensions)) return null
  }
  return dimensions
}

export function browserPreviewImageDimensions(buffer: Uint8Array) {
  const dimensions =
    pngDimensions(buffer) ??
    gifDimensions(buffer) ??
    jpegDimensions(buffer) ??
    webpDimensions(buffer) ??
    icoDimensions(buffer)
  return safeBrowserPreviewImageDimensions(dimensions) ? dimensions : null
}
