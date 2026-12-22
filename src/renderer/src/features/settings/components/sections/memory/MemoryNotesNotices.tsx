import type { NoteRecord } from '@shared/types/memory'
import type { MemoryAlwaysLoadedGroup, MemoryNotesPage } from '@shared/types/memory-notes-page'
import { Button } from '@/shared/ui/Button'

export interface Deletion {
  readonly notes: readonly NoteRecord[]
}

export function plural(count: number, one: string) {
  return `${String(count)} ${count === 1 ? one : `${one}s`}`
}

export function OverLimitNotice({ group }: { readonly group: MemoryAlwaysLoadedGroup }) {
  if (group.overLimit === 0) return null
  const loaded = group.notes.length - group.overLimit
  return (
    <p role="status" className="border-b border-border px-5 py-2 text-xs text-error-text">
      Over the limit: Sessions load the first {plural(loaded, 'note')} and leave out{' '}
      {String(group.overLimit)}. Unpin or shorten notes so every pinned note loads.
    </p>
  )
}

export function DeletionLine(props: {
  readonly deletion: Deletion | null
  readonly busy: boolean
  readonly onUndo: (notes: readonly NoteRecord[]) => void
}) {
  const { deletion } = props
  if (!deletion) return null
  const [first] = deletion.notes
  const what =
    deletion.notes.length === 1 && first ? `“${first.text}”` : plural(deletion.notes.length, 'note')
  // Shortened notes cannot be restored without overwriting the provider's full note (ADR 0097).
  const restorable = deletion.notes.filter((note) => note.shortened !== true)
  const skippedShortened = deletion.notes.length - restorable.length
  return (
    <div
      role="status"
      className="flex items-center gap-3 rounded-lg border border-border bg-bg-secondary px-5 py-2 text-xs text-text-secondary"
    >
      <span className="min-w-0 flex-1 truncate">
        Deleted {what}
        {restorable.length === 0
          ? ' · shortened notes cannot be undone here.'
          : skippedShortened > 0
            ? ` · ${plural(skippedShortened, 'shortened note')} cannot be undone here.`
            : ''}
      </span>
      {restorable.length > 0 ? (
        <Button size="xs" disabled={props.busy} onClick={() => props.onUndo(restorable)}>
          Undo
        </Button>
      ) : null}
    </div>
  )
}

/** The providers that are on but did not answer, so their notes are missing (ADR 0097). */
export function SkippedProviders(props: {
  readonly page: Extract<MemoryNotesPage, { kind: 'loaded' }>
}) {
  const skipped = props.page.skippedProviders ?? []
  if (skipped.length === 0) return null
  return (
    <div
      role="status"
      className="rounded-lg border border-warning/30 bg-warning/5 px-5 py-3 text-xs text-text-secondary"
    >
      {skipped.map((provider) => (
        <p key={provider.providerKey}>
          Notes from {provider.name} are missing: {provider.reason}
        </p>
      ))}
    </div>
  )
}
