import type { SearchedNotesToolDetails } from '@shared/types/memory'
import { ChevronDown } from 'lucide-react'
import { useState } from 'react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { useToolRowSessionId } from '../hooks/ToolRowSessionContext'
import { noteSourceLabel, useNoteSourceTitles } from '../hooks/useNoteSourceTitles'
import { MemoryIcon } from './MemoryIcon'

function foundLabel(count: number) {
  return count === 0 ? 'none found' : `${String(count)} found`
}

/**
 * A `search_notes` row (#622 decision 20): `Searched notes · "<query>" · N found`, which opens to
 * the notes it found, each with whether it is always loaded and where it came from.
 */
export function NoteSearchRow({ search }: { readonly search: SearchedNotesToolDetails }) {
  const [expanded, setExpanded] = useState(false)
  const sessionId = useToolRowSessionId()
  const titles = useNoteSourceTitles(
    search.notes.flatMap((note) => (note.sourceSessionId ? [note.sourceSessionId] : [])),
    expanded,
  )
  const found = search.notes.length
  const summary = (
    <>
      <MemoryIcon badge="searched" className="size-3.5 shrink-0 text-text-muted" />
      <span className="min-w-0 flex-1 truncate">
        <span className="font-medium text-text-secondary">Searched notes</span>
        {' · '}
        <span className="text-text-primary">“{search.query}”</span>
        {' · '}
        {foundLabel(found)}
      </span>
    </>
  )
  if (found === 0) {
    return (
      <div className="flex min-h-6 items-center gap-2 py-0.5 text-sm text-text-muted">
        {summary}
      </div>
    )
  }
  return (
    <div data-note-search="">
      <Button
        variant="unstyled"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
        className="flex min-h-6 w-full min-w-0 items-center gap-2 py-0.5 text-left text-sm text-text-muted"
      >
        {summary}
        <ChevronDown
          aria-hidden="true"
          className={cn(
            'size-3 shrink-0 text-text-muted transition-transform',
            expanded && 'rotate-180',
          )}
        />
      </Button>
      {expanded ? (
        <ul className="mt-1 ml-5.5 flex flex-col gap-2 rounded-lg border border-border bg-bg-secondary/50 px-3 py-2">
          {search.notes.map((note) => {
            const source = noteSourceLabel(note.sourceSessionId, titles, sessionId)
            return (
              <li key={`${note.scope}:${note.noteId}`} className="flex flex-col gap-0.5">
                <span className="text-sm text-text-primary [overflow-wrap:anywhere]">
                  {note.text}
                </span>
                <span className="text-xs text-text-muted">
                  {note.load === 'always' ? 'Always loaded' : 'On demand'}
                  {source === null ? null : ` · ${source}`}
                </span>
              </li>
            )
          })}
        </ul>
      ) : null}
    </div>
  )
}
