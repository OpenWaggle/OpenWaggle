import type {
  WorkspaceBinaryFileReadResult,
  WorkspaceFileReadResult,
} from '@shared/types/workspace-files'

/**
 * An image or PDF preview carries its bytes as a `Uint8Array`, which the Session protocol's JSON
 * cannot hold. The Session Host sends them as base64 (`dataBase64`), and the window turns them
 * back into bytes before the renderer sees the read, so the renderer's contract is unchanged.
 * The largest preview is 25 MiB (`BINARY_PREVIEW_MAX_BYTES`), about 34 MiB as base64, inside one
 * 64 MiB Local Session message.
 */
type WorkspaceBinaryFileReadWire = Omit<WorkspaceBinaryFileReadResult, 'data'> & {
  readonly dataBase64: string
}

export function toWorkspaceFileReadWire(result: WorkspaceFileReadResult) {
  if (!('data' in result)) return result
  const { data, ...rest } = result
  const wire: WorkspaceBinaryFileReadWire = {
    ...rest,
    dataBase64: Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString('base64'),
  }
  return wire
}

/** The read as the renderer takes it; any other answer passes on as the Host gave it. */
export function fromWorkspaceFileReadWire(result: unknown) {
  if (typeof result !== 'object' || result === null || !('dataBase64' in result)) return result
  const { dataBase64, ...rest } = result
  if (typeof dataBase64 !== 'string') return result
  return { ...rest, data: new Uint8Array(Buffer.from(dataBase64, 'base64')) }
}
