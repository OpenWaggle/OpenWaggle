import { SAVE_NOTE_TOOL_NAME } from '@shared/constants/memory'
import type { ToolCallResultPayload } from '@/features/chat/lib/tool-call-block'
import { useRefreshNoteChangesOnResult } from '../hooks/useNoteChange'
import { noteToolView } from '../lib/note-tool-view'
import { NoteChangeRow, NoteDeclinedRow } from './NoteChangeRow'
import { NotePendingRow } from './NotePendingRow'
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

/** A `save_note` call of the Run still going that has no result yet, or only a partial one. */
function isRunningSave({ name, result, isStreaming }: Omit<NoteToolCallBlockProps, 'toolCallId'>) {
  return (
    name === SAVE_NOTE_TOOL_NAME &&
    isStreaming === true &&
    (result === undefined || result.state === 'partial')
  )
}

/**
 * A note tool's row (#622 decision 20). Once the call's result recorded what it wrote or found,
 * the row says so in Memory's words. A save still running says it is saving, or waiting for the
 * user's OK; any other call running, refused or failed is a plain tool row.
 */
export function NoteToolCallBlock({ toolCallId, ...props }: NoteToolCallBlockProps) {
  const view = noteToolView(props.name, props.result)
  useRefreshNoteChangesOnResult(props.name === SAVE_NOTE_TOOL_NAME && props.result !== undefined)
  if (view?.kind === 'change') return <NoteChangeRow toolCallId={toolCallId} change={view.change} />
  if (view?.kind === 'declined') return <NoteDeclinedRow declined={view.declined} />
  if (view?.kind === 'search') return <NoteSearchRow search={view.search} />
  if (isRunningSave(props)) return <NotePendingRow args={props.args} />
  return <ToolCallBlock {...props} />
}
