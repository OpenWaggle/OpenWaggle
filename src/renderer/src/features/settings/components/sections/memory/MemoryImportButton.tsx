import { useState } from 'react'
import { Button } from '@/shared/ui/Button'
import { MemoryImportDialog } from './MemoryImportDialog'

/**
 * "Import from other tools…" (#622 slice 16): Hermes and OpenClaw memory, or any Markdown file,
 * into Personal notes of the provider in use, through a review.
 */
export function MemoryImportButton() {
  const [open, setOpen] = useState(false)
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button size="sm" onClick={() => setOpen(true)}>
        Import from other tools…
      </Button>
      <span className="text-xs text-text-tertiary">
        Bring in Hermes or OpenClaw memory, or any Markdown file.
      </span>
      {open ? <MemoryImportDialog onClose={() => setOpen(false)} /> : null}
    </div>
  )
}
