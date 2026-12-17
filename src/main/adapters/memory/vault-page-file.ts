/**
 * One Markdown page of the user's vault as the Vault provider reads and writes it (#622 decision
 * 24). Every page is read as the user wrote it. Its `openwaggle` property decides how it loads:
 * `always` puts it at the start of every Session, `never` keeps it out of Memory entirely, and any
 * other page is found by search. A page whose header carries `x-openwaggle-id` with Comb's fields
 * (ADR 0085) may be one of the agent's own pages; where it lives decides that (`vault-layout.ts`).
 *
 * The agent's pages keep Comb's header, with the load kind as `openwaggle: always`. Pinning a page
 * the user wrote changes only that property: the header is spliced, so every other key, comment
 * and the page's text stay byte for byte.
 */
import type { NoteLoadKind } from '@shared/types/memory'
import type { Note } from '../../domain/memory/note'
import { editFrontmatter, type FrontmatterEdit } from './comb-frontmatter-edit'
import {
  frontmatterValue,
  type NoteLoadField,
  readNoteFields,
  rewriteNoteFile,
  serializeNoteFile,
} from './comb-note-file'

const LOAD_PROPERTY = 'openwaggle'
const ALWAYS = 'always'
const NEVER = 'never'
const HEADER_PATTERN = /^---[ \t]*\r?\n([\s\S]*?)^---[ \t]*(?:\r?\n|$)/m
/** A header that does not parse may still say `never`; such a page is left out, never read. */
const NEVER_LINE_PATTERN = /^openwaggle:\s*["']?never["']?\s*$/m

/** Where the agent's pages keep their load kind: `openwaggle: always`, or nothing. */
const VAULT_LOAD_FIELD: NoteLoadField = {
  entry: (note) => {
    const entry: Readonly<Record<string, string>> =
      note.load === 'always' ? { [LOAD_PROPERTY]: ALWAYS } : {}
    return entry
  },
  edit: (note) => pinEdit(note.load === 'always'),
}

function pinEdit(pinned: boolean) {
  const edit: FrontmatterEdit = pinned
    ? { path: [LOAD_PROPERTY], value: ALWAYS }
    : { path: [LOAD_PROPERTY] }
  return edit
}

/**
 * What a page holds: `never`, which Memory leaves out, or a `page` with its load kind, its text
 * after the header, and the agent's note when the header carries one (`agentReason` says why one
 * that has `x-openwaggle-id` could not be read).
 */
export type VaultPageReading =
  | { readonly kind: 'never' }
  | {
      readonly kind: 'page'
      readonly load: NoteLoadKind
      readonly body: string
      readonly agent: { readonly note: Note; readonly retired: boolean } | null
      readonly agentReason?: string
    }

/** The header's YAML and everything after its closing line, as written. */
function splitHeader(content: string) {
  const match = HEADER_PATTERN.exec(content)
  if (match?.index !== 0) return null
  return { yaml: match[1] ?? '', rest: content.slice(match[0].length) }
}

function propertyOf(value: unknown, key: string) {
  const property: unknown =
    typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined
  return property
}

function hasAgentMark(value: unknown) {
  return propertyOf(value, 'x-openwaggle-id') !== undefined
}

function agentOf(value: unknown, body: string, load: NoteLoadKind) {
  if (!hasAgentMark(value)) return { agent: null }
  const reading = readNoteFields(value, body, load)
  if (reading.kind === 'note') {
    return { agent: { note: reading.note, retired: reading.retired } }
  }
  return {
    agent: null,
    agentReason: reading.kind === 'unreadable' ? reading.reason : 'not a note',
  }
}

const NEVER_PAGE: VaultPageReading = { kind: 'never' }

function plainPage(body: string) {
  const reading: VaultPageReading = { kind: 'page', load: 'on-demand', body, agent: null }
  return reading
}

export function readVaultPage(content: string) {
  const header = splitHeader(content)
  if (header === null) return plainPage(content.trim())
  const body = header.rest.trim()
  const parsed = frontmatterValue(header.yaml)
  if (!parsed.ok) return NEVER_LINE_PATTERN.test(header.yaml) ? NEVER_PAGE : plainPage(body)
  const property = propertyOf(parsed.value, LOAD_PROPERTY)
  if (property === NEVER) return NEVER_PAGE
  const load: NoteLoadKind = property === ALWAYS ? 'always' : 'on-demand'
  const reading: VaultPageReading = {
    kind: 'page',
    load,
    body,
    ...agentOf(parsed.value, body, load),
  }
  return reading
}

/** A new page for the agent's note: Comb's header, then its details. */
export function serializeAgentPage(note: Note) {
  return serializeNoteFile(note, VAULT_LOAD_FIELD)
}

/** The agent's page after `note` replaced the one it held; keys others added stay. */
export function rewriteAgentPage(content: string, note: Note) {
  return rewriteNoteFile(content, note, VAULT_LOAD_FIELD)
}

/**
 * A page the user wrote, pinned or unpinned: only its `openwaggle` property changes. A page with
 * no header gets one; a header left empty by unpinning goes.
 */
export function withPagePin(content: string, pinned: boolean) {
  const header = splitHeader(content)
  const pinLine = `${LOAD_PROPERTY}: ${ALWAYS}\n`
  if (header === null) return pinned ? `---\n${pinLine}---\n${content}` : content
  if (header.yaml.trim() === '') return pinned ? `---\n${pinLine}---\n${header.rest}` : header.rest
  const parsed = frontmatterValue(header.yaml)
  if (!parsed.ok || typeof parsed.value !== 'object' || parsed.value === null) {
    throw new Error('Its header is not a list of properties OpenWaggle can change.')
  }
  const keys = Object.keys(parsed.value)
  if (!pinned && keys.length === 1 && keys[0] === LOAD_PROPERTY) return header.rest
  const yaml = editFrontmatter(header.yaml, [pinEdit(pinned)])
  return `---\n${yaml}${yaml.endsWith('\n') ? '' : '\n'}---\n${header.rest}`
}
