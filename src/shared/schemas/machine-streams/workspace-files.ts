import { Schema } from '@shared/schema'

/**
 * The workspace files area's machine streams and acknowledgements (revision 35, ADR 0079,
 * package D). `local-session-machine.ts` folds every area's declarations into the stream kinds,
 * the data they carry and the `stream-ack` union, so the area changes them here only.
 */

/**
 * Changes under one watched Working path, one stream per path (plan §4.2). `paths: []` with
 * `overflow: true` tells the window to read the listing again.
 */
export const WORKSPACE_FILES_MACHINE_STREAMS = {
  'workspace-files-changed': Schema.Struct({
    workingPath: Schema.String,
    paths: Schema.Array(Schema.String),
    overflow: Schema.Boolean,
  }),
}

/** Workspace file streams need no acknowledgement beyond the credit every stream returns. */
export const WORKSPACE_FILES_MACHINE_STREAM_ACKS = [] as const
