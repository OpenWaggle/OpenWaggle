import * as Effect from 'effect/Effect'

/** The part of an open `FileSystem.File` a bounded range read uses. */
interface FileRangeReader<E> {
  readonly read: (
    buffer: Uint8Array,
    options: { readonly position: bigint },
  ) => Effect.Effect<number, E>
}

/** Up to `length` bytes from `position`, continuing across short reads until the end of file. */
export function readBoundedFileRange<E>(
  file: FileRangeReader<E>,
  length: number,
  position: number,
) {
  return Effect.gen(function* () {
    const buffer = new Uint8Array(length)
    let bytesRead = 0
    while (bytesRead < buffer.length) {
      const read = yield* file.read(buffer.subarray(bytesRead), {
        position: BigInt(position + bytesRead),
      })
      if (read === 0) break
      bytesRead += read
    }
    return buffer.subarray(0, bytesRead)
  })
}
