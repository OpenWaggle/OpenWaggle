import { useEffect, useRef } from 'react'
import { cn } from '@/shared/lib/cn'

interface ModalDialogProps {
  /** Accessible name. Omit when `labelledBy` points at a visible heading. */
  readonly label?: string
  /** Id of a visible heading that names the dialog (preferred over `label`). */
  readonly labelledBy?: string
  /** Invoked on Escape, a click outside the panel, and any native close. */
  readonly onClose: () => void
  /** Disable every user dismissal while an operation owns the dialog. */
  readonly dismissible?: boolean
  /** Classes for the dialog panel itself. */
  readonly className?: string
  readonly children: React.ReactNode
}

/**
 * Modal built on the native `<dialog>` element, which provides focus trapping,
 * Escape-to-close, top-layer stacking, and inert background content for free —
 * none of which a `role="dialog"` div gets (react-doctor/prefer-html-dialog).
 *
 * Mount it only while the modal should be shown; it opens on mount. A click on the backdrop
 * closes it like Escape does; a text selection dragged out of the panel does not, since light
 * dismiss needs the press to start outside too.
 */
export function ModalDialog({
  label,
  labelledBy,
  onClose,
  dismissible = true,
  className,
  children,
}: ModalDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog || dialog.open) return
    // jsdom (component tests) doesn't implement showModal.
    if (typeof dialog.showModal === 'function') dialog.showModal()
    else dialog.open = true
  }, [])

  return (
    <dialog
      ref={dialogRef}
      {...(labelledBy ? { 'aria-labelledby': labelledBy } : { 'aria-label': label })}
      aria-busy={!dismissible || undefined}
      // Chromium's light dismiss: a press and release both outside the panel requests a close
      // through the same `cancel` event as Escape, so `dismissible` governs both.
      closedby="any"
      onCancel={(event) => {
        // Keep ownership in React and avoid a second callback from the native
        // close event. This is also what makes an in-flight dialog truly modal.
        event.preventDefault()
        if (dismissible) onClose()
      }}
      onClose={() => {
        if (dismissible) onClose()
      }}
      className={cn(
        // Tailwind's preflight sets `margin: 0` on every element, which overrides the
        // UA stylesheet's `margin: auto` that centres a modal dialog — so centring
        // must be restored explicitly here.
        'z-50 m-auto max-h-(--modal-max-height) w-full max-w-155 overflow-y-auto rounded-xl border border-border-light bg-bg-secondary text-text-primary shadow-2xl backdrop:bg-bg/55 [--modal-max-height:90vh]',
        className,
      )}
    >
      {children}
    </dialog>
  )
}
