import { useId } from 'react'
import { Button } from '@/shared/ui/Button'
import { ModalDialog } from '@/shared/ui/ModalDialog'
import type { NoteLinkQuestion } from './use-note-link'

/** "an obsidian: link", "a zotero: link". */
const STARTS_WITH_VOWEL = /^[aeiou]/u

/**
 * Asks once before a note's link opens in another app (Q53): "Memory Notebook wants to open an
 * obsidian: link." Allow is remembered for that extension and scheme; Cancel opens nothing and
 * remembers nothing.
 */
export function NoteLinkApprovalDialog(props: {
  readonly question: NoteLinkQuestion
  readonly busy: boolean
  readonly onAllow: () => void
  readonly onCancel: () => void
}) {
  const headingId = useId()
  const { extensionName, scheme } = props.question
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
          <p className="text-xs leading-5 text-text-secondary">
            Allow links from {extensionName} to open in other apps ({scheme}:)? OpenWaggle remembers
            your answer for {extensionName} and {scheme}: links. You can take it back in the
            extension’s details in Settings &gt; Extensions.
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
