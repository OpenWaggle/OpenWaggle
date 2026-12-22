import { lazy, Suspense, useState } from 'react'
import { Button } from '@/shared/ui/Button'
import { useMemoryImport } from './use-memory-import'

const MemoryImportDialog = lazy(() =>
  import('./MemoryImportDialog').then((module) => ({ default: module.MemoryImportDialog })),
)

/**
 * The dialog's state and reads stay with the page, so the dialog's own chunk holds only its view
 * and reaches no query module of the startup graph.
 */
function ImportDialogHost(props: { readonly onClose: () => void }) {
  const controls = useMemoryImport()
  return (
    <Suspense fallback={null}>
      <MemoryImportDialog controls={controls} onClose={props.onClose} />
    </Suspense>
  )
}

/**
 * "Import from other tools…" (#622 slice 16): Hermes and OpenClaw memory, or any Markdown file,
 * into Personal notes where new notes are saved, through a review.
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
      {open ? <ImportDialogHost onClose={() => setOpen(false)} /> : null}
    </div>
  )
}
