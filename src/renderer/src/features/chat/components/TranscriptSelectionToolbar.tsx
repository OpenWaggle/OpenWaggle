import { createPortal } from 'react-dom'
import { Button } from '@/shared/ui/Button'
import { useTranscriptSelectionActions } from '../hooks/useTranscriptSelectionActions'
import type { TranscriptSelectionHost } from '../lib/transcript-selection-input'

/**
 * Add to chat and Copy for a selection in the transcript. Add to chat quotes the agent replies and
 * reasoning the selection reaches as a Transcript quote; Copy copies everything selected, as it
 * shows. Pressing a button keeps the selection, so the actions read it.
 */
export function TranscriptSelectionToolbar({ host }: { readonly host: TranscriptSelectionHost }) {
  const { toolbar, toolbarRef, addToChat, copy } = useTranscriptSelectionActions(host)
  if (toolbar === null) return null
  return createPortal(
    <div
      ref={toolbarRef}
      role="toolbar"
      aria-label="Transcript selection actions"
      className="fixed z-30 flex items-center overflow-hidden rounded border border-border bg-bg-secondary shadow-sm"
      style={{ left: toolbar.left, top: toolbar.top }}
      onMouseDown={(event) => event.preventDefault()}
    >
      <Button
        size="xs"
        variant="ghost"
        className="rounded-none"
        disabled={!toolbar.canQuote}
        title={toolbar.canQuote ? undefined : 'Only an agent reply or its reasoning can be quoted'}
        onClick={() => {
          void addToChat()
        }}
      >
        Add to chat
      </Button>
      <span className="h-4 w-px bg-border" />
      <Button size="xs" variant="ghost" className="rounded-none" onClick={copy}>
        Copy
      </Button>
    </div>,
    document.body,
  )
}
