import { useId } from 'react'
import { Button } from '@/shared/ui/Button'
import { ModalDialog } from '@/shared/ui/ModalDialog'
import type { NoteLinkQuestion } from './use-note-link'

/** "an obsidian: link", "a zotero: link". */
const STARTS_WITH_VOWEL = /^[aeiou]/u

/**
 * Asks once before a note's link opens in another app (Q53): "Memory Notebook wants to open an
 * obsidian: link", with the extension's ID under its name, since two extensions can share a name.
 * Allow covers any link of that scheme from that extension, and the text says so; Cancel opens
 * nothing and remembers nothing.
 */
export function NoteLinkApprovalDialog(props: {
  readonly question: NoteLinkQuestion
  readonly busy: boolean
  readonly onAllow: () => void
  readonly onCancel: () => void
}) {
  const headingId = useId()
  const { extensionId, extensionName, scheme } = props.question
  return (
    <ModalDialog
      labelledBy={headingId}
      onClose={props.onCancel}
      dismissible={!props.busy}
      className="max-w-105"
    >
      <div className="flex flex-col gap-3 p-5">
        <div className="flex flex-col gap-1.5">
          <h2 id={headingId} className="text-sm font-semibold break-words text-text-primary">
            {extensionName} wants to open {STARTS_WITH_VOWEL.test(scheme) ? 'an' : 'a'} {scheme}:
            link
          </h2>
          <p className="font-mono text-xs break-all text-text-muted">{extensionId}</p>
          <p className="text-xs leading-5 text-text-secondary">
            Allow opens any {scheme}: link from {extensionName} in the app that handles it, now and
            later, without asking again. You can take it back in the extension’s details in Settings
            &gt; Extensions.
          </p>
        </div>
        <div className="mt-2 flex justify-end gap-2">
          <Button size="sm" disabled={props.busy} onClick={props.onCancel}>
            Cancel
          </Button>
          <Button variant="primary" size="sm" disabled={props.busy} onClick={props.onAllow}>
            Allow
          </Button>
        </div>
      </div>
    </ModalDialog>
  )
}
