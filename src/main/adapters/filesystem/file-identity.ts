/**
 * A file's identity, its device and inode, in the numbers `ProtectedFileStatus` and Node's number
 * stat report (ADR 0089). FileSystem reads them as bigints; code that compares a FileSystem stat
 * with a protected handle's status, or hands `device:inode` to a child that prints its own
 * `fstat`, converts them here so both sides read the same numbers.
 */
import type * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'

export interface FileIdentity {
  readonly device: number
  readonly inode: number
}

/** A FileSystem stat's device and inode as Node's number stat reports them. */
export function fileIdentityOf(info: FileSystem.File.Info) {
  const identity: FileIdentity = {
    device: Number(info.dev),
    inode: Number(Option.getOrElse(info.ino, () => 0n)),
  }
  return identity
}

/** Whether two identities name the same file. */
export function sameFileIdentity(left: FileIdentity, right: FileIdentity) {
  return left.device === right.device && left.inode === right.inode
}

/** `device:inode`, as a child process prints it from its own `fstat` to compare. */
export function fileIdentityText(identity: FileIdentity) {
  return `${String(identity.device)}:${String(identity.inode)}`
}
