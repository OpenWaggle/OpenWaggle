import type { SessionExportResourceInput } from '@shared/types/session-export-operation'
import { Context, type Effect } from 'effect'
import type { SessionExportArtifactError } from '../errors'

/** An open export resource: read by position, measured and identified through its descriptor. */
export interface SessionExportSourceFile {
  /** Reads into `buffer` at `offset` from file `position`; resolves with the bytes read. */
  readonly read: (
    buffer: Uint8Array,
    offset: number,
    length: number,
    position: number,
  ) => Promise<number>
  readonly status: () => Promise<{ readonly kind: string; readonly size: number }>
  /** Device and inode as the system reports them, exactly. */
  readonly exactIdentity: () => Promise<{ readonly device: bigint; readonly inode: bigint }>
  readonly close: () => Promise<void>
}

export interface ResolvedSessionExportResource {
  readonly path: string
  /**
   * An already-authorized descriptor. Consumers must never reopen the caller-controlled path:
   * doing so would reintroduce a check/use race after workspace confinement was established.
   */
  readonly sourceHandle: SessionExportSourceFile
  readonly size: number
  readonly identity: {
    readonly dev: number | bigint
    readonly ino: number | bigint
  }
}

export interface SessionExportResourceResolverShape {
  readonly resolve: (input: {
    readonly sessionId: string
    readonly resource: SessionExportResourceInput
    /** Canonical workspace root authorized immediately before this resource read. */
    readonly expectedWorkspacePath?: string
  }) => Effect.Effect<ResolvedSessionExportResource, SessionExportArtifactError>
}

export class SessionExportResourceResolver extends Context.Service<
  SessionExportResourceResolver,
  SessionExportResourceResolverShape
>()('@openwaggle/SessionExportResourceResolver') {}
