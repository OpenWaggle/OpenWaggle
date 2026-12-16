/**
 * Who owns a file the platform FileSystem read (ADR 0083); what a failure is, and a file's times
 * and size, are in src/main/platform/platform-file-errors.ts.
 */
import type * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'

/** Whether `info` is owned by `uid`; with no `uid` (Windows), or no owner recorded, it is. */
export function ownedBy(info: FileSystem.File.Info, uid: number | undefined) {
  return (
    uid === undefined ||
    Option.match(info.uid, { onNone: () => true, onSome: (owner) => owner === uid })
  )
}
