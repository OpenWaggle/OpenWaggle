/**
 * The notes one set holds in the vault (#622 decision 24), from the pages the index keeps. A page
 * is the agent's when its header carries its ID (`memory-id`, or `x-openwaggle-id` on a page in the
 * earlier layout, see `vault-agent-page.ts`) and it lies in the
 * set's agent folder, however it was renamed or moved there; it reads as the agent's note. Every
 * other page reads as a page the user wrote: read-only, its file name as its text, the page as its
 * details, and an ID from where it is. When two pages carry one ID, the first by path keeps it.
 * The index keeps no page text in memory, so a user page's details are read from the index file
 * (`noteWithPage`) only for the notes an operation returns or compares.
 */
import {
  formatPageNoteId,
  type Note,
  type NoteScope,
  noteTextAsOneLine,
  PAGE_NOTE_ID_DIGEST_BYTES,
} from '../../domain/memory/note'
import { sha256 } from '../platform/hashing'
import type { IndexedPage } from './vault-index'
import { agentHolds, scopeHolds, type VaultLayout } from './vault-layout'
import { pageTitle } from './vault-page-names'

const HEX_RADIX = 16
const HEX_PAIR = 2

/** A note of the set and the page it comes from. */
export interface VaultNote {
  /** The note; a user page's has no details here (`noteWithPage` adds them). */
  readonly note: Note
  readonly page: IndexedPage
}

/** The ID of the user's page at `path`, the same while the page stays there. */
export function pageNoteId(path: string) {
  const hex = sha256(path, 'hex')
  const digest = new Uint8Array(PAGE_NOTE_ID_DIGEST_BYTES)
  for (let index = 0; index < digest.length; index += 1) {
    digest[index] = Number.parseInt(
      hex.slice(index * HEX_PAIR, index * HEX_PAIR + HEX_PAIR),
      HEX_RADIX,
    )
  }
  return formatPageNoteId(digest)
}

function userPageNote(page: IndexedPage) {
  const slash = page.path.lastIndexOf('/')
  const note: Note = {
    id: pageNoteId(page.path),
    environmentId: '',
    text: noteTextAsOneLine(pageTitle(page.path.slice(slash + 1))),
    ...(slash > 0 ? { pageFolder: page.path.slice(0, slash) } : {}),
    load: page.load,
    createdAt: page.createdAt,
    updatedAt: page.modifiedAt,
    generatedBy: 'user',
    readOnly: true,
  }
  return note
}

/** The whole note: a user page's details are its text, read from the index file. */
export function noteWithPage(held: VaultNote, bodyOf: (path: string) => string) {
  if (held.note.readOnly !== true) return held.note
  const body = bodyOf(held.page.path)
  const note: Note = body ? { ...held.note, details: body } : held.note
  return note
}

function byAge(left: VaultNote, right: VaultNote) {
  return (
    left.note.createdAt - right.note.createdAt ||
    left.note.id.localeCompare(right.note.id) ||
    left.page.path.localeCompare(right.page.path)
  )
}

/** The set's notes, oldest first, leaving out agent pages OKF's `status` retires. */
export function vaultNotes(
  pages: ReadonlyMap<string, IndexedPage>,
  layout: VaultLayout,
  scope: NoteScope,
) {
  const held = [...pages.values()]
    .filter((page) => page.kind === 'page' && scopeHolds(layout, scope, page.path))
    .sort((left, right) => left.path.localeCompare(right.path))
  const agentIds = new Set<string>()
  const notes: VaultNote[] = []
  for (const page of held) {
    const agent = page.agent !== null && agentHolds(layout, scope, page.path) ? page.agent : null
    if (agent !== null && !agentIds.has(agent.note.id)) {
      agentIds.add(agent.note.id)
      if (!agent.retired) notes.push({ note: agent.note, page })
      continue
    }
    notes.push({ note: userPageNote(page), page })
  }
  return notes.sort(byAge)
}
