import { SAVE_NOTE_TOOL_NAME } from '@shared/constants/memory'
import type { ToolCallResultPayload } from '@/features/chat/lib/tool-call-block'
import { useRefreshNoteChangesOnResult } from '../hooks/useNoteChange'
import { noteToolView } from '../lib/note-tool-view'
import { NoteChangeRow, NoteDeclinedRow } from './NoteChangeRow'
import { NoteSearchRow } from './NoteSearchRow'
import { ToolCallBlock } from './ToolCallBlock'

interface NoteToolCallBlockProps {
  readonly toolCallId: string
  readonly name: string
  readonly args: string
  readonly state: string
  readonly result?: ToolCallResultPayload
  readonly isStreaming?: boolean
}

/**
 * A note tool's row (#622 decision 20). Once the call's result recorded what it wrote or found,
 * the row says so in Memory's words; a call still running, refused or failed is a plain tool row.
 */
export function NoteToolCallBlock({ toolCallId, ...props }: NoteToolCallBlockProps) {
  const view = noteToolView(props.name, props.result)
  useRefreshNoteChangesOnResult(props.name === SAVE_NOTE_TOOL_NAME && props.result !== undefined)
  if (view?.kind === 'change') return <NoteChangeRow toolCallId={toolCallId} change={view.change} />
  if (view?.kind === 'declined') return <NoteDeclinedRow declined={view.declined} />
  if (view?.kind === 'search') return <NoteSearchRow search={view.search} />
  return <ToolCallBlock {...props} />
}
