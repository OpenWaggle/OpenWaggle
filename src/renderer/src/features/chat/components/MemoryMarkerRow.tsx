import type { MemoryTranscriptMarker } from '@shared/types/memory'
import { useNavigate } from '@tanstack/react-router'
import { ChevronDown, Library, RefreshCw, TriangleAlert } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { CONVERSATION_MEMORY } from '../constants/memory'
import { useNoteSourceTitles } from '../hooks/useNoteSourceTitles'
import {
  loadedNotesLabel,
  noteOriginLabel,
  notesChangedEntries,
  notesChangedLabel,
  overLimitCount,
} from '../lib/memory-marker-view'

type Marker<Kind extends MemoryTranscriptMarker['kind']> = Extract<
  MemoryTranscriptMarker,
  { kind: Kind }
>

function useOpenMemorySettings() {
  const navigate = useNavigate()
  return () =>
    void navigate({ to: '/settings/$tab', params: { tab: CONVERSATION_MEMORY.SETTINGS_TAB } })
}

function Toggle({
  expanded,
  onToggle,
  icon,
  label,
}: {
  readonly expanded: boolean
  readonly onToggle: () => void
  readonly icon: ReactNode
  readonly label: string
}) {
  return (
    <Button
      variant="unstyled"
      aria-expanded={expanded}
      onClick={onToggle}
      className="inline-flex shrink-0 items-center gap-1.5 rounded-md px-1.5 py-0.5 text-xs text-text-tertiary transition-colors hover:bg-bg-hover hover:text-text-secondary"
    >
      {icon}
      {label}
      <ChevronDown
        aria-hidden="true"
        className={cn('size-3 text-text-muted transition-transform', expanded && 'rotate-180')}
      />
    </Button>
  )
}

/** "5 Personal notes loaded": the always-loaded notes the conversation opened with. */
function LoadedNotesLine({ marker }: { readonly marker: Marker<'loaded'> }) {
  const [expanded, setExpanded] = useState(false)
  const openSettings = useOpenMemorySettings()
  const overLimit = overLimitCount(marker)
  return (
    <div className="flex flex-col items-center gap-2" data-memory-marker="loaded">
      <Toggle
        expanded={expanded}
        onToggle={() => setExpanded(!expanded)}
        icon={<Library aria-hidden="true" className="size-3.5 text-text-muted" />}
        label={loadedNotesLabel(marker)}
      />
      {expanded ? (
        <div className="flex w-full flex-col gap-2 rounded-lg border border-border bg-bg-secondary/50 px-3 py-2.5 text-sm">
          {marker.notes.length > 0 ? (
            <ul className="list-disc space-y-0.5 pl-4 text-text-secondary">
              {marker.notes.map((note) => (
                <li key={`${note.scope}:${note.noteId}`} className="[overflow-wrap:anywhere]">
                  {note.text}
                </li>
              ))}
            </ul>
          ) : null}
          <p className="text-xs text-text-muted">
            Always loaded when this Chat started
            {overLimit > 0
              ? ` · ${String(overLimit)} more passed the always-loaded limit and were left out`
              : ''}
          </p>
          {overLimit > 0 ? (
            <Button
              variant="link"
              size="none"
              className="self-start text-xs"
              onClick={openSettings}
            >
              Open Memory settings
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

const CHANGE_SIGN = { added: '+', changed: '~', removed: '−' } as const

/** "Notes changed in another Chat · 1 added": where an update from elsewhere arrived. */
function NotesChangedDivider({ marker }: { readonly marker: Marker<'changed'> }) {
  const [expanded, setExpanded] = useState(false)
  const entries = notesChangedEntries(marker)
  const titles = useNoteSourceTitles(
    entries.flatMap((entry) => (entry.origin.kind === 'session' ? [entry.origin.sessionId] : [])),
    expanded,
  )
  return (
    <div className="flex flex-col gap-1" data-memory-marker="changed">
      <div className="flex items-center gap-2 py-1 text-xs text-text-tertiary">
        <span className="h-px flex-1 bg-border" aria-hidden="true" />
        <Toggle
          expanded={expanded}
          onToggle={() => setExpanded(!expanded)}
          icon={<RefreshCw aria-hidden="true" className="size-3.5 text-text-muted" />}
          label={notesChangedLabel(marker)}
        />
        <span className="h-px flex-1 bg-border" aria-hidden="true" />
      </div>
      {expanded ? (
        <ul className="flex flex-col gap-2 rounded-lg border border-border bg-bg-secondary/50 px-3 py-2 text-sm">
          {entries.map((entry) => {
            const origin = noteOriginLabel(entry.origin, titles)
            return (
              <li key={`${entry.change}:${entry.scope}:${entry.noteId}`} className="flex gap-2">
                <span aria-hidden="true" className="w-3 shrink-0 text-center text-text-muted">
                  {CHANGE_SIGN[entry.change]}
                </span>
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span
                    className={cn(
                      'text-text-primary [overflow-wrap:anywhere]',
                      entry.change === 'removed' && 'text-text-tertiary line-through',
                    )}
                  >
                    {entry.previousText === undefined ? null : (
                      <span className="text-text-tertiary line-through">{entry.previousText}</span>
                    )}
                    {entry.previousText === undefined ? null : ' → '}
                    {entry.text}
                  </span>
                  {origin === null ? null : (
                    <span className="text-xs text-text-muted">{origin}</span>
                  )}
                </span>
              </li>
            )
          })}
        </ul>
      ) : null}
    </div>
  )
}

/** The warning above a reply whose Run could not reach Memory, with the way to Settings. */
function MemoryUnavailableWarning({ marker }: { readonly marker: Marker<'unavailable'> }) {
  const openSettings = useOpenMemorySettings()
  return (
    <div
      role="status"
      className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/5 px-3 py-2 text-sm text-text-secondary"
      data-memory-marker="unavailable"
    >
      <TriangleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-warning" />
      <p className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        {marker.openingKept
          ? 'Notes can’t be saved or searched for this message.'
          : 'Notes weren’t loaded for this message.'}{' '}
        {marker.reason}{' '}
        <Button variant="link" size="none" className="inline" onClick={openSettings}>
          Open Memory settings
        </Button>
      </p>
    </div>
  )
}

/**
 * A Memory marker in the transcript (#622 decision 20): the notes the Chat opened with, notes
 * changed elsewhere since, or a message whose Run could not reach Memory.
 */
export function MemoryMarkerRow({ marker }: { readonly marker: MemoryTranscriptMarker }) {
  if (marker.kind === 'loaded') return <LoadedNotesLine marker={marker} />
  if (marker.kind === 'changed') return <NotesChangedDivider marker={marker} />
  return <MemoryUnavailableWarning marker={marker} />
}
