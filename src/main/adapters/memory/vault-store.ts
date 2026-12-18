/**
 * Changes the Vault provider makes in the vault (#622 decisions 23 and 24), each under a write lock
 * every Session Host takes, as Comb does. The lock is in OpenWaggle's data folder beside the
 * vault's index (`vault-indexes.ts`), so nothing is written in the vault outside the agent folder.
 * The agent saves, corrects and removes only its own pages. A new page goes in the set's agent
 * folder, named after the note; a correction writes its new page and removes the old one, so none
 * of the old text stays; an edit that changes a page's text renames it when it still has the name
 * OpenWaggle gave it. The user's pages are read-only: the one change made to one is its `openwaggle` property, when the user pins
 * or unpins it in Settings, and a save that changes any other field fails before anything is
 * written.
 */
import type { Note, NoteId, NoteScope } from '../../domain/memory/note'
import { createLogger } from '../../logger'
import { MemoryProviderError } from '../../ports/memory-provider'
import { mapWithConcurrency } from '../../utils/map-with-concurrency'
import { withProcessFileLock } from '../mcp/process-file-lock'
import { folderFileNames, readPageFile, removePageFile, writePageFile } from './vault-files'
import { rewritePageFile, settlePageBackup } from './vault-page-backup'
import { agentFolderOf, type VaultLayout } from './vault-layout'
import { noteWithPage, type VaultNote } from './vault-notes'
import { rewriteAgentPage, serializeAgentPage } from './vault-agent-page'
import { withPagePin } from './vault-page-file'
import { pageFileStem, pageTitle, uniquePageFileName } from './vault-page-names'

const logger = createLogger('vault')

/** Another Host's write takes milliseconds; a lock held longer belongs to a stuck process. */
const WRITE_LOCK_WAIT_MS = 10_000
/** Page files removed at once; each is a separate file, so the order does not matter. */
const PAGE_REMOVALS_AT_ONCE = 8

export interface VaultStoreContext {
  readonly root: string
  /** The file the write lock is taken on, outside the vault. */
  readonly writeLock: string
  /** Where a user's page is kept while a pin rewrites it, outside the vault. */
  readonly pageBackup: string
  /** A page's text as the index last read it. */
  readonly bodyOf: (path: string) => string
  readonly layout: VaultLayout
  readonly scope: NoteScope
  /** The set's notes as the index read them just now. */
  readonly notes: readonly VaultNote[]
}

function folderOf(path: string) {
  const slash = path.lastIndexOf('/')
  return slash === -1 ? '' : path.slice(0, slash)
}

function nameOf(path: string) {
  return path.slice(path.lastIndexOf('/') + 1)
}

function readOnlyError(notes: readonly Note[]) {
  const named = notes.map((note) => `${note.id} (${JSON.stringify(note.text)})`).join(', ')
  return new MemoryProviderError(
    'invalid',
    `${named} ${notes.length === 1 ? 'is a page' : 'are pages'} the user wrote in their vault; OpenWaggle never changes or removes them.`,
  )
}

/**
 * Removes the pages of `notes`, a few at once, except those `keep` names; returns the IDs whose
 * page is gone, kept ones included.
 */
async function removePages(
  root: string,
  notes: readonly VaultNote[],
  keep: (held: VaultNote) => boolean = () => false,
) {
  const gone = await mapWithConcurrency(notes, PAGE_REMOVALS_AT_ONCE, async (held) =>
    keep(held) || (await removePageFile(root, held.page.path)) ? [held.note.id] : [],
  )
  return gone.flat()
}

/**
 * Runs `change` under the vault's write lock, after putting back a page a pin left cut short: a
 * crash, or a failed put-back, leaves its backup beside the index. Logged by path only.
 */
function locked<T>(context: VaultStoreContext, change: () => Promise<T>) {
  return withProcessFileLock(
    context.writeLock,
    async () => {
      const settled = await settlePageBackup(context.root, context.pageBackup)
      if (settled !== null) logger.warn('Settled a vault page backup a write left', settled)
      return change()
    },
    { waitUntilAvailable: true, maxWaitMs: WRITE_LOCK_WAIT_MS },
  )
}

/** Whether `name` is the one OpenWaggle gives a page about `text`, a clash number included. */
function namedAfter(name: string, text: string) {
  const stem = pageFileStem(text).toLowerCase()
  const title = pageTitle(name).toLowerCase()
  if (title === stem) return true
  const suffix = title.startsWith(`${stem} `) ? title.slice(stem.length + 1) : ''
  return /^\d+$/.test(suffix)
}

/** A free file name for `text` in `folder`, where the names in `freed` count as free. */
async function freeName(
  context: VaultStoreContext,
  folder: string,
  text: string,
  freed: readonly string[],
) {
  const names = await folderFileNames(context.root, folder)
  const free = new Set(freed.map((name) => name.toLowerCase()))
  const taken = new Set(names.map((name) => name.toLowerCase()).filter((name) => !free.has(name)))
  return uniquePageFileName(text, (name) => taken.has(name.toLowerCase()))
}

function join(folder: string, name: string) {
  return folder ? `${folder}/${name}` : name
}

/** Writes the agent's note: its page rewritten in place or renamed, or a new page. */
async function writeAgentPage(
  context: VaultStoreContext,
  note: Note,
  existing: VaultNote | undefined,
  replaced: readonly VaultNote[],
) {
  if (existing === undefined) {
    const folder = agentFolderOf(context.layout, context.scope)
    const freed = replaced.filter((old) => folderOf(old.page.path) === folder)
    const name = await freeName(
      context,
      folder,
      note.text,
      freed.map((old) => nameOf(old.page.path)),
    )
    const path = join(folder, name)
    await writePageFile(context.root, path, serializeAgentPage(note))
    return path
  }
  const { path } = existing.page
  const content = (await readPageFile(context.root, path)) ?? serializeAgentPage(note)
  const renames = note.text !== existing.note.text && namedAfter(nameOf(path), existing.note.text)
  const target = renames
    ? join(folderOf(path), await freeName(context, folderOf(path), note.text, [nameOf(path)]))
    : path
  await writePageFile(context.root, target, rewriteAgentPage(content, note))
  if (target.toLowerCase() !== path.toLowerCase()) await removePageFile(context.root, path)
  return target
}

/**
 * Pins or unpins the user's page, read again under the lock so an edit made since the index read
 * it stays, and rewritten in place so the file keeps its mode and creation time. The page as it
 * was is kept in the data folder until the rewrite is done, so a failed write puts it back.
 */
async function pinUserPage(context: VaultStoreContext, page: VaultNote, note: Note) {
  const content = await readPageFile(context.root, page.page.path)
  const pinned = content === null ? null : pagePinned(page, content, note.load === 'always')
  if (pinned === content) return
  if (
    pinned === null ||
    !(await rewritePageFile(context.root, page.page.path, pinned, context.pageBackup))
  ) {
    throw readOnlyError([page.note])
  }
}

/** The page's text pinned or unpinned; a header that cannot take the pin fails naming the page. */
function pagePinned(page: VaultNote, content: string, pinned: boolean) {
  try {
    return withPagePin(content, pinned)
  } catch (error) {
    if (!(error instanceof MemoryProviderError)) throw error
    throw new MemoryProviderError(
      'invalid',
      `${page.page.path} cannot be ${pinned ? 'pinned' : 'unpinned'}. ${error.message}`,
      { cause: error },
    )
  }
}

/** Whether `note` is the stored note with at most its pin changed: every other field the same. */
function onlyPinDiffers(stored: Note, note: Note) {
  const fields = new Set([...Object.keys(stored), ...Object.keys(note)])
  fields.delete('load')
  return [...fields].every((field) => Reflect.get(stored, field) === Reflect.get(note, field))
}

function notOnlyPinError(note: Note) {
  return new MemoryProviderError(
    'invalid',
    `${note.id} (${JSON.stringify(note.text)}) is a page the user wrote in their vault; OpenWaggle changes only whether it is pinned, never its text, details or other fields.`,
  )
}

/** Saves `note` and removes the agent pages it replaces; returns the IDs removed. */
export function saveVaultNote(context: VaultStoreContext, note: Note, replaces: readonly NoteId[]) {
  const byId = new Map(context.notes.map((held) => [held.note.id, held]))
  const existing = byId.get(note.id)
  const replaced = replaces.flatMap((id) => (id === note.id ? [] : (byId.get(id) ?? [])))
  const readOnly = replaced.filter((held) => held.note.readOnly === true).map((held) => held.note)
  const userPage = existing?.note.readOnly === true ? existing : undefined
  if (userPage && replaced.length > 0) readOnly.unshift(userPage.note)
  if (readOnly.length > 0) return Promise.reject(readOnlyError(readOnly))
  if (userPage && !onlyPinDiffers(noteWithPage(userPage, context.bodyOf), note)) {
    return Promise.reject(notOnlyPinError(userPage.note))
  }
  return locked(context, async () => {
    if (userPage) {
      await pinUserPage(context, userPage, note)
      return []
    }
    const written = (await writeAgentPage(context, note, existing, replaced)).toLowerCase()
    // The written page may carry a replaced note's path, so it is kept rather than removed.
    return removePages(context.root, replaced, (old) => old.page.path.toLowerCase() === written)
  })
}

/** Removes the agent pages `ids` names; returns the IDs the set held. */
export function deleteVaultNotes(context: VaultStoreContext, ids: readonly NoteId[]) {
  const wanted = new Set<string>(ids)
  const named = context.notes.filter((held) => wanted.has(held.note.id))
  const readOnly = named.filter((held) => held.note.readOnly === true).map((held) => held.note)
  if (readOnly.length > 0) return Promise.reject(readOnlyError(readOnly))
  if (named.length === 0) return Promise.resolve([])
  return locked(context, () => removePages(context.root, named))
}
