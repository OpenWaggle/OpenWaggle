import { type RefObject, useEffect } from 'react'
import { isEscapeOutsideTextEntry, useEscapeHotkey } from '@/shared/hooks/useEscapeHotkey'

const SHEET_FOCUSABLE_SELECTOR =
  'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'

/**
 * True when another overlay owns Escape (a modal `<dialog open>` above the sheet, or a popover /
 * nested dialog inside the sheet), so pressing Escape closes that layer first.
 */
function yieldsSidebarEscapeToOverlay(sheetRoot: HTMLElement | null, event: KeyboardEvent) {
  const openDialog = Array.from(document.querySelectorAll<HTMLDialogElement>('dialog[open]')).find(
    (dialog) => sheetRoot === null || !sheetRoot.contains(dialog),
  )
  if (openDialog !== undefined) return true
  if (!(event.target instanceof Element)) return false
  return event.target.closest('[popover]') !== null || event.target.closest('dialog') !== null
}

/** Moves focus into the mobile sheet on open and traps Tab cycling while it is open. */
function useMobileSheetFocusTrap(navRef: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const nav = navRef.current
    if (nav === null) return

    queueMicrotask(() => {
      if (!nav.contains(document.activeElement)) {
        const target = nav.querySelector<HTMLElement>(SHEET_FOCUSABLE_SELECTOR)
        ;(target ?? nav).focus({ preventScroll: true })
      }
    })

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || yieldsSidebarEscapeToOverlay(nav, event)) return
      const focusable = Array.from(
        nav.querySelectorAll<HTMLElement>(SHEET_FOCUSABLE_SELECTOR),
      ).filter((element) => element.getClientRects().length > 0 && element.tabIndex >= 0)
      if (focusable.length === 0) {
        event.preventDefault()
        nav.focus({ preventScroll: true })
        return
      }
      const first = focusable[0]
      const last = focusable.at(-1)
      const current = document.activeElement
      if (event.shiftKey && (current === first || !nav.contains(current))) {
        event.preventDefault()
        last?.focus({ preventScroll: true })
        return
      }
      if (!event.shiftKey && (current === last || !nav.contains(current))) {
        event.preventDefault()
        first?.focus({ preventScroll: true })
      }
    }

    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [navRef])
}

interface SidebarMobileSheetEffectsProps {
  readonly navRef: RefObject<HTMLElement | null>
  readonly onClose: () => void
}

/**
 * Keyboard & focus management mounted only while the narrow-viewport modal sidebar sheet is open.
 * Deferred into `sidebar-deferred` so desktop startup pays none of its bundle cost.
 */
export function SidebarMobileSheetEffects({ navRef, onClose }: SidebarMobileSheetEffectsProps) {
  useEscapeHotkey(onClose, {
    enabled: true,
    shouldHandle: (event) =>
      isEscapeOutsideTextEntry(event) && !yieldsSidebarEscapeToOverlay(navRef.current, event),
  })
  useMobileSheetFocusTrap(navRef)
  return null
}
