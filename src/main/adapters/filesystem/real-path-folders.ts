/**
 * What `realPathAsStored` learned about each real folder it went through: the folder's identity
 * (device, inode, modification time, and the mode and owner that decide who may look into it), each name looked up in it (an entry, a link and its target,
 * or nothing), and on macOS the names the folder stores. Adding, removing, renaming or replacing an
 * entry changes the folder's modification time, so all of it holds while the identity is the same.
 * A folder modified within `UNSETTLED_MS` of being read may change again within the same clock
 * tick unseen, so it is not trusted by a later call; calls running at the same time still share it.
 */
import * as Effect from 'effect/Effect'
import type * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import { isPlatformError, type PlatformError } from 'effect/PlatformError'

/** A folder whose modification time is this close to when it was read may still be changing. */
const UNSETTLED_MS = 2_000
/** Folders kept per file system; the least recently used go first. */
const MAX_KEPT_FOLDERS = 1_024
/** Names kept per folder state; past this the folder's are dropped and looked up afresh. */
const MAX_KEPT_NAMES = 1_024

/** One name in a folder: nothing there, an entry in the case the folder stores, or a link. */
export type FolderChild =
  | { readonly kind: 'missing'; readonly error: PlatformError }
  | { readonly kind: 'entry'; readonly stored: string }
  | { readonly kind: 'link'; readonly target: string }

/** Which folder it is, when its entries last changed, and who may look into it. */
interface FolderIdentity {
  readonly device: bigint
  readonly inode: bigint | undefined
  readonly modifiedAt: number | undefined
  readonly mode: number
  readonly owner: number | undefined
  readonly group: number | undefined
}

export interface FolderState {
  readonly identity: FolderIdentity
  readonly readAt: number
  readonly children: Map<string, Promise<FolderChild>>
  entries: Promise<readonly string[]> | undefined
}

/** Runs a FileSystem operation from Promise code; a failure rejects with its PlatformError. */
export function runFile<A>(effect: Effect.Effect<A, PlatformError>) {
  return Effect.runPromise(effect)
}

function identityOf(info: FileSystem.File.Info) {
  const identity: FolderIdentity = {
    device: info.dev,
    inode: Option.getOrUndefined(info.ino),
    modifiedAt: Option.getOrUndefined(Option.map(info.mtime, (at) => at.getTime())),
    mode: info.mode,
    owner: Option.getOrUndefined(info.uid),
    group: Option.getOrUndefined(info.gid),
  }
  return identity
}

function sameIdentity(left: FolderIdentity, right: FolderIdentity) {
  return (
    left.device === right.device &&
    left.inode === right.inode &&
    left.modifiedAt === right.modifiedAt &&
    left.mode === right.mode &&
    left.owner === right.owner &&
    left.group === right.group
  )
}

/** Whether a later call may trust what was read: the folder was settled when it was read. */
function settled(state: FolderState) {
  const { modifiedAt } = state.identity
  return modifiedAt !== undefined && modifiedAt < state.readAt - UNSETTLED_MS
}

/** The folders one file system's real paths went through, and the checks running now. */
export class RealPathFolders {
  private readonly kept = new Map<string, FolderState>()
  private readonly checking = new Map<string, Promise<FolderState>>()
  private readonly fs: FileSystem.FileSystem

  constructor(fs: FileSystem.FileSystem) {
    this.fs = fs
  }

  /** What is known of `folder` now: kept while its identity is unchanged, else read afresh. */
  state(folder: string) {
    const running = this.checking.get(folder)
    if (running) return running
    const check = this.check(folder)
    this.checking.set(folder, check)
    const done = () => {
      if (this.checking.get(folder) === check) this.checking.delete(folder)
    }
    check.then(done, done)
    return check
  }

  /** The kept state of `folder` a later call may use without reading it, if any. */
  trusted(folder: string) {
    const state = this.kept.get(folder)
    return state && settled(state) ? state : undefined
  }

  /** Whether `folder` is still the one `state` describes. */
  async unchanged(folder: string, state: FolderState) {
    return (await this.state(folder)) === state
  }

  /** `name` in the real folder `folder`, looked up once per folder state. */
  child(folder: string, state: FolderState, name: string, path: string, storedCase: boolean) {
    const known = state.children.get(name)
    if (known) return known
    const looked = this.lookUp(folder, state, name, path, storedCase)
    if (state.children.size >= MAX_KEPT_NAMES) state.children.clear()
    state.children.set(name, looked)
    // Only a name that is not there is kept as missing: another failure is looked up again.
    const forget = () => {
      if (state.children.get(name) === looked) state.children.delete(name)
    }
    looked.then((child) => {
      if (child.kind === 'missing' && child.error.reason._tag !== 'NotFound') forget()
    }, forget)
    return looked
  }

  private async check(folder: string) {
    const identity = identityOf(await runFile(this.fs.stat(folder)))
    const known = this.kept.get(folder)
    if (known && sameIdentity(known.identity, identity) && settled(known)) {
      this.kept.delete(folder)
      this.kept.set(folder, known)
      return known
    }
    const state: FolderState = {
      identity,
      readAt: Date.now(),
      children: new Map(),
      entries: undefined,
    }
    this.kept.delete(folder)
    this.kept.set(folder, state)
    const oldest = this.kept.keys().next()
    if (this.kept.size > MAX_KEPT_FOLDERS && !oldest.done) this.kept.delete(oldest.value)
    return state
  }

  private async lookUp(
    folder: string,
    state: FolderState,
    name: string,
    path: string,
    storedCase: boolean,
  ) {
    let info: FileSystem.File.Info
    try {
      info = await runFile(this.fs.lstat(path))
    } catch (error) {
      if (isPlatformError(error)) return { kind: 'missing', error } satisfies FolderChild
      throw error
    }
    if (info.type === 'SymbolicLink') {
      return { kind: 'link', target: await runFile(this.fs.readLink(path)) } satisfies FolderChild
    }
    if (!storedCase) return { kind: 'entry', stored: name } satisfies FolderChild
    state.entries ??= runFile(this.fs.readDirectory(folder)).catch(() => [])
    return { kind: 'entry', stored: storedName(await state.entries, name) } satisfies FolderChild
  }
}

/**
 * `name` as its folder stores it: itself when the folder holds it exactly, else the one entry that
 * differs only in letter case. Several such entries (a case-sensitive volume) or none leave it.
 */
function storedName(entries: readonly string[], name: string) {
  if (entries.includes(name)) return name
  const lowerName = name.toLowerCase()
  const matches = entries.filter((entry) => entry.toLowerCase() === lowerName)
  return matches.length === 1 ? (matches[0] ?? name) : name
}

const foldersOf = new WeakMap<FileSystem.FileSystem, RealPathFolders>()

/** The folders kept for `fs`: one set per file system, so a test's has its own. */
export function realPathFolders(fs: FileSystem.FileSystem) {
  let folders = foldersOf.get(fs)
  if (!folders) {
    folders = new RealPathFolders(fs)
    foldersOf.set(fs, folders)
  }
  return folders
}
