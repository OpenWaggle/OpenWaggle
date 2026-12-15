/**
 * Comb's two reserved OKF 0.3 files in a store folder (§3.1). `index.md` lists the folder's notes
 * (§8) in an "Always loaded" and an "On demand" section, and an "Expired" one when any have
 * expired; Comb regenerates it after every change and keeps its frontmatter (§8.1). `log.md`
 * records each change under a `## YYYY-MM-DD` heading, newest first (§9). A log entry names a
 * note only by its ID, never by its text, so removing a note leaves none of its words behind
 * (decision 23).
 *
 * Comb maintains `index.md` and `log.md` only in a folder that is a Comb store: its `index.md`
 * carries `x-openwaggle-store`, or the folder had neither file and Comb created both. A folder
 * the user chose may be an Obsidian vault with an index or a log of its own; Comb leaves both
 * byte for byte as they are.
 */
import { safeDecodeUnknown, Schema } from '@shared/schema'
import { stringify } from 'yaml'
import { isNoteExpired, type Note, type NoteScope } from '../../domain/memory/note'
import { frontmatterValue, splitFrontmatter } from './comb-note-file'

const FRONTMATTER_FENCE = '---'
const OKF_VERSION = '0.3'
const ISO_DATE_LENGTH = 10
const LOG_TITLE = '# Log'

const storeIdentitySchema = Schema.Struct({
  'x-openwaggle-store': Schema.Literals(['personal', 'project']),
  'x-openwaggle-project': Schema.optionalKey(Schema.String),
})

/**
 * What an existing `index.md` says about its folder: `comb`, Comb's own index for one store,
 * with its frontmatter kept as written; or `foreign`, someone else's index, which Comb leaves be.
 */
export type CombIndexReading =
  | { readonly kind: 'comb'; readonly scope: NoteScope; readonly frontmatter: string }
  | { readonly kind: 'foreign' }

const FOREIGN_INDEX: CombIndexReading = { kind: 'foreign' }

export function readCombIndex(content: string) {
  const parts = splitFrontmatter(content)
  if (!parts) return FOREIGN_INDEX
  const parsed = frontmatterValue(parts.yaml)
  const decoded = parsed.ok ? safeDecodeUnknown(storeIdentitySchema, parsed.value) : null
  if (!decoded?.success) return FOREIGN_INDEX
  const projectPath = decoded.data['x-openwaggle-project']
  const scope: NoteScope =
    decoded.data['x-openwaggle-store'] === 'personal'
      ? { kind: 'personal' }
      : { kind: 'project', projectPath: projectPath ?? '' }
  const reading: CombIndexReading = { kind: 'comb', scope, frontmatter: parts.yaml }
  return reading
}

export function sameScope(left: NoteScope, right: NoteScope) {
  if (left.kind === 'personal' || right.kind === 'personal') return left.kind === right.kind
  return left.projectPath === right.projectPath
}

/** The frontmatter of a new store's `index.md`: OKF's bundle fields and the store it holds. */
export function newIndexFrontmatter(scope: NoteScope) {
  const store =
    scope.kind === 'personal'
      ? {
          title: 'Personal notes',
          description: "Notes OpenWaggle's agents keep about you, one per file.",
          'x-openwaggle-store': 'personal',
        }
      : {
          title: 'Project notes',
          description: "Notes OpenWaggle's agents keep about one project, one per file.",
          'x-openwaggle-store': 'project',
          'x-openwaggle-project': scope.projectPath,
        }
  return stringify({ okf_version: OKF_VERSION, ...store }, { lineWidth: 0 })
}

function entry(note: Note) {
  return `* [${note.id}](${note.id}.md) - ${note.text.replace(/\s+/g, ' ').trim()}`
}

function section(title: string, notes: readonly Note[]) {
  const heading = `# ${title}`
  return notes.length === 0 ? heading : [heading, '', ...notes.map(entry)].join('\n')
}

/** `index.md` listing `notes` under `frontmatter`, kept from the file Comb last wrote. */
export function combIndexText(frontmatter: string, notes: readonly Note[], now: number) {
  const expired = notes.filter((note) => isNoteExpired(note, now))
  const current = notes.filter((note) => !isNoteExpired(note, now))
  const sections = [
    section(
      'Always loaded',
      current.filter((note) => note.load === 'always'),
    ),
    section(
      'On demand',
      current.filter((note) => note.load === 'on-demand'),
    ),
    ...(expired.length > 0 ? [section('Expired', expired)] : []),
  ]
  const yaml = frontmatter.endsWith('\n') ? frontmatter : `${frontmatter}\n`
  return `${FRONTMATTER_FENCE}\n${yaml}${FRONTMATTER_FENCE}\n\n${sections.join('\n\n')}\n`
}

/** One change for `log.md`, in prose that names notes only by ID. */
export type CombLogChange =
  | { readonly kind: 'added' | 'changed' | 'removed'; readonly id: string }
  | { readonly kind: 'replaced'; readonly id: string; readonly by: string }

function noteLink(id: string) {
  return `[${id}](${id}.md)`
}

export function combLogEntry(change: CombLogChange) {
  if (change.kind === 'replaced') {
    return `* **Update**: Note ${change.id} replaced by ${noteLink(change.by)}.`
  }
  if (change.kind === 'added') return `* **Creation**: Note ${noteLink(change.id)} added.`
  if (change.kind === 'changed') return `* **Update**: Note ${noteLink(change.id)} changed.`
  return `* **Removal**: Note ${change.id} removed.`
}

/** The UTC date of `now` for a `log.md` heading. */
export function logDate(now: number) {
  return new Date(now).toISOString().slice(0, ISO_DATE_LENGTH)
}

/**
 * `log.md` with `entries` added at the top of today's section, which goes first when the log has
 * none yet. Everything already in the log stays as it was.
 */
export function withLogEntries(existing: string | null, date: string, entries: readonly string[]) {
  const lines = (existing ?? `${LOG_TITLE}\n`).replace(/\r\n/g, '\n').split('\n')
  insertLogEntries(lines, date, entries)
  const text = lines.join('\n')
  return text.endsWith('\n') ? text : `${text}\n`
}

function insertLogEntries(lines: string[], date: string, entries: readonly string[]) {
  const firstHeading = lines.findIndex((line) => line.startsWith('## '))
  if (firstHeading === -1) {
    while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
    lines.push('', `## ${date}`, ...entries, '')
    return
  }
  if (lines[firstHeading]?.slice('## '.length).trim() === date) {
    lines.splice(firstHeading + 1, 0, ...entries)
    return
  }
  lines.splice(firstHeading, 0, `## ${date}`, ...entries, '')
}
