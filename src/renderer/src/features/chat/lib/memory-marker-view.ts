import type {
  LoadedNoteEntry,
  MemoryTranscriptMarker,
  NoteChangeOrigin,
} from '@shared/types/memory'

type Marker<Kind extends MemoryTranscriptMarker['kind']> = Extract<
  MemoryTranscriptMarker,
  { kind: Kind }
>

function countLabel(count: number, noun: string) {
  return `${String(count)} ${noun}${count === 1 ? '' : 's'}`
}

function scopeCount(notes: readonly LoadedNoteEntry[], scope: LoadedNoteEntry['scope']) {
  return notes.filter((note) => note.scope === scope).length
}

/** How many always-loaded notes the opening left out for the limit. */
export function overLimitCount(marker: Marker<'loaded'>) {
  return marker.sets.reduce((total, set) => total + set.overLimit, 0)
}

/** "5 Personal notes loaded", "· 2 over the limit" when the opening left some out. */
export function loadedNotesLabel(marker: Marker<'loaded'>) {
  const personal = scopeCount(marker.notes, 'personal')
  const project = scopeCount(marker.notes, 'project')
  const loaded =
    personal > 0 && project > 0
      ? `${String(personal)} Personal and ${countLabel(project, 'Project note')} loaded`
      : project > 0
        ? `${countLabel(project, 'Project note')} loaded`
        : `${countLabel(personal, 'Personal note')} loaded`
  const overLimit = overLimitCount(marker)
  return overLimit > 0 ? `${loaded} · ${String(overLimit)} over the limit` : loaded
}

/** One note an update named, as the divider lists it. */
export interface NotesChangedEntry {
  readonly change: 'added' | 'changed' | 'removed'
  readonly noteId: string
  readonly scope: 'personal' | 'project'
  readonly text: string
  readonly previousText?: string
  readonly origin: NoteChangeOrigin
}

export function notesChangedEntries(marker: Marker<'changed'>) {
  return marker.updates.flatMap((update) => {
    const entries: NotesChangedEntry[] = [
      ...update.added.map((note) => ({ change: 'added' as const, ...note })),
      ...update.changed.map(({ previousText, ...note }) => ({
        change: 'changed' as const,
        ...note,
        // A page whose text changed under the same title has no earlier title to strike through.
        ...(previousText === note.text ? {} : { previousText }),
      })),
      ...update.removed.map((note) => ({ change: 'removed' as const, ...note })),
    ]
    return entries
  })
}

/** Where the changes came from: another Chat, the Memory page, or both. */
function changedWhere(entries: readonly NotesChangedEntry[]) {
  const fromSession = entries.some((entry) => entry.origin.kind === 'session')
  const fromSettings = entries.some((entry) => entry.origin.kind === 'settings')
  if (fromSession && !fromSettings) return 'in another Chat'
  if (fromSettings && !fromSession) return 'on the Memory page'
  return 'elsewhere'
}

/** "Notes changed in another Chat · 1 added". */
export function notesChangedLabel(marker: Marker<'changed'>) {
  const entries = notesChangedEntries(marker)
  const count = (change: NotesChangedEntry['change']) =>
    entries.filter((entry) => entry.change === change).length
  const parts = (['added', 'changed', 'removed'] as const)
    .map((change) => (count(change) > 0 ? `${String(count(change))} ${change}` : null))
    .filter((part) => part !== null)
  return `Notes changed ${changedWhere(entries)} · ${parts.join(', ')}`
}

/** "From “Plan the Lisbon trip”", for one note in the divider; null while titles load. */
export function noteOriginLabel(
  origin: NoteChangeOrigin,
  titles: ReadonlyMap<string, string> | null,
) {
  if (origin.kind === 'settings') return 'From the Memory page'
  if (origin.kind === 'unknown') return null
  if (titles === null) return null
  const title = titles.get(origin.sessionId)
  return title === undefined ? 'From a deleted Chat' : `From “${title}”`
}
