/**
 * One Markdown page of the user's vault as the Vault provider reads and writes it (#622 decision
 * 24). Every page is read as the user wrote it. Its `openwaggle` property decides how it loads:
 * `always` puts it at the start of every Session, `never` keeps it out of Memory entirely, and any
 * other page is found by search. A page whose header carries `memory-id`, or `x-openwaggle-id` with
 * Comb's fields as pages written before 2026-12-18 do, may be one of the agent's own pages; where
 * it lives decides that (`vault-layout.ts`). The agent's pages are laid out in
 * `vault-agent-page.ts`.
 *
 * Pinning a page the user wrote changes only that property: the header is spliced, so every other
 * key, comment and the page's text stay byte for byte.
 */
import type { NoteLoadKind } from '@shared/types/memory'
import type { Note } from '../../domain/memory/note'
import { editFrontmatter } from './comb-frontmatter-edit'
import { frontmatterValue, readNoteFields } from './comb-note-file'
import { AGENT_PAGE_ID, readAgentPage } from './vault-agent-page'
import { ALWAYS, LOAD_PROPERTY, NEVER, pinEdit } from './vault-page-pin'

const HEADER_PATTERN = /^---[ \t]*\r?\n([\s\S]*?)^---[ \t]*(?:\r?\n|$)/m
/**
 * A header that does not parse may still say `never`, with any spacing, quoting or comment; such a
 * page is left out, never read.
 */
const NEVER_LINE_PATTERN =
  /^[ \t]*(["']?)openwaggle\1[ \t]*:[ \t]*(["']?)never\2[ \t]*(?:#.*)?\r?$/m
/** The ID key of agent pages written before 2026-12-18, with Comb's fields. */
const EARLIER_AGENT_PAGE_ID = 'x-openwaggle-id'

/**
 * What a page holds: `never`, which Memory leaves out, or a `page` with its load kind, its text
 * after the header (an agent page's details), and the agent's note when the header carries one
 * (`agentReason` says why one with an ID could not be read).
 */
export type VaultPageReading =
  | { readonly kind: 'never' }
  | {
      readonly kind: 'page'
      readonly load: NoteLoadKind
      readonly body: string
      readonly agent: { readonly note: Note; readonly retired: boolean } | null
      readonly agentReason?: string
      /** The YAML error codes of a header that does not parse, read as the page's text instead. */
      readonly headerErrors?: readonly string[]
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

/** The header read as an agent page, in the current layout or the earlier one; null without an ID. */
function agentReading(value: unknown, body: string, load: NoteLoadKind) {
  if (propertyOf(value, AGENT_PAGE_ID) !== undefined) return readAgentPage(value, body, load)
  if (propertyOf(value, EARLIER_AGENT_PAGE_ID) !== undefined) {
    return readNoteFields(value, body, load)
  }
  return null
}

/**
 * The agent's note when the header carries one, and the page's text left for search: the details
 * of an agent page in the current layout, whose first line is the note's text, or the whole body.
 * `agentReason` says why a header with an ID could not be read.
 */
function agentOf(value: unknown, body: string, load: NoteLoadKind) {
  const reading = agentReading(value, body, load)
  if (reading === null) return { agent: null, body }
  if (reading.kind === 'note') {
    return {
      agent: { note: reading.note, retired: reading.retired },
      body: reading.note.details ?? '',
    }
  }
  return {
    agent: null,
    body,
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
  if (!parsed.ok) {
    if (NEVER_LINE_PATTERN.test(header.yaml)) return NEVER_PAGE
    const reading: VaultPageReading = { ...plainPage(body), headerErrors: parsed.codes }
    return reading
  }
  const property = propertyOf(parsed.value, LOAD_PROPERTY)
  if (property === NEVER) return NEVER_PAGE
  const load: NoteLoadKind = property === ALWAYS ? 'always' : 'on-demand'
  const reading: VaultPageReading = { kind: 'page', load, ...agentOf(parsed.value, body, load) }
  return reading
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
