import { type ReactNode, type RefObject, useEffect, useRef } from 'react'
import { cn } from '@/shared/lib/cn'
import { Button } from './Button'
import {
  RIGHT_PANEL_RAIL_INSET_VAR,
  SHEET_MAX_WIDTH_PX,
  SHEET_VIEWPORT_WIDTH,
} from './right-sidebar-layout-sizing'

interface RightSidebarSheetProps {
  readonly children: ReactNode
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly focusFallback?: RefObject<HTMLElement | null>
}

const FOCUSABLE_SELECTOR =
  '[data-right-sidebar-focus-target="true"], button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'

/**
 * Another overlay owns the key: a modal dialog above the sheet, or (for Escape) a menu, a popover
 * or a dialog inside it, which closes itself first, one layer for each press: a menu through
 * `useEscapeHotkey`, a dialog through its native cancel.
 */
function yieldsKeyToOverlay(aside: HTMLElement, event: KeyboardEvent) {
  const topLayerDialog = Array.from(
    document.querySelectorAll<HTMLDialogElement>('dialog[open]'),
  ).find((dialog) => dialog !== aside && !aside.contains(dialog))
  if (topLayerDialog) return true
  if (event.key !== 'Escape' || !(event.target instanceof Element)) return false
  const nearestDialog = event.target.closest('dialog')
  return (
    event.target.closest('[popover]') !== null ||
    (nearestDialog !== null && nearestDialog !== aside)
  )
}

export function RightSidebarSheet({
  children,
  open,
  onOpenChange,
  focusFallback,
}: RightSidebarSheetProps) {
  const asideRef = useRef<HTMLDialogElement>(null)
  const openerRef = useRef<HTMLElement | null>(null)
  // Where focus last came into the sheet from: a panel that moves focus inside as it mounts does so
  // before the open effect below runs, which then finds focus inside already.
  const enteredFromRef = useRef<HTMLElement | null>(null)
  const fallbackFocusIdRef = useRef<string | null>(null)
  const onOpenChangeRef = useRef(onOpenChange)
  useEffect(() => {
    onOpenChangeRef.current = onOpenChange
  }, [onOpenChange])
  useEffect(() => {
    const aside = asideRef.current
    if (!open || !aside) return
    const active = document.activeElement
    const outside =
      active instanceof HTMLElement && active !== document.body && !aside.contains(active)
    const opener = outside ? active : aside.contains(active) ? enteredFromRef.current : null
    openerRef.current = opener
    const summaryPanel = opener?.closest<HTMLElement>('[id^="session-summary-"]')
    fallbackFocusIdRef.current = summaryPanel ? `${summaryPanel.id}-toggle` : null

    const handleKeyDown = (event: KeyboardEvent) => {
      if (yieldsKeyToOverlay(aside, event)) return
      if (event.key === 'Escape') {
        event.preventDefault()
        onOpenChangeRef.current(false)
        return
      }
      if (event.key !== 'Tab') return
      // An initial-focus target with tabindex="-1" (such as a panel title) is not a Tab stop.
      const focusable = Array.from(aside.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
        (element) => element.getClientRects().length > 0 && element.tabIndex >= 0,
      )
      if (focusable.length === 0) {
        event.preventDefault()
        aside.focus({ preventScroll: true })
        return
      }
      const first = focusable[0]
      const last = focusable.at(-1)
      const active = document.activeElement
      // Focus on a programmatic target (tabindex="-1", such as a title) counts as the start.
      const offCycle = active instanceof HTMLElement && !focusable.includes(active)
      if (event.shiftKey && (active === first || !aside.contains(active) || offCycle)) {
        event.preventDefault()
        last?.focus({ preventScroll: true })
        return
      }
      if (!event.shiftKey && (active === last || !aside.contains(active))) {
        event.preventDefault()
        first?.focus({ preventScroll: true })
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    queueMicrotask(() => {
      // A panel that opened at one place (the Change request inspector at a check's log) already
      // moved focus there: its first control must not take it back.
      if (aside.contains(document.activeElement)) return
      const target = aside.querySelector<HTMLElement>(FOCUSABLE_SELECTOR)
      ;(target ?? aside).focus({ preventScroll: true })
    })
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      enteredFromRef.current = null
      queueMicrotask(() => {
        const openerTarget = openerRef.current?.isConnected ? openerRef.current : null
        const fallbackTarget = fallbackFocusIdRef.current
          ? document.getElementById(fallbackFocusIdRef.current)
          : null
        ;(openerTarget ?? fallbackTarget ?? focusFallback?.current)?.focus({ preventScroll: true })
      })
    }
  }, [focusFallback, open])

  return (
    <div
      inert={!open}
      aria-hidden={!open}
      className={cn(
        'fixed inset-y-0 left-0 z-50 transition-opacity duration-200 ease-out',
        open ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0',
      )}
      // The Panel rail stays usable at the window edge (ADR 0043).
      style={{ right: `var(${RIGHT_PANEL_RAIL_INSET_VAR}, 0px)` }}
    >
      <Button
        variant="unstyled"
        aria-label="Close right sidebar"
        className="absolute inset-0 bg-bg/35 backdrop-blur-[2px]"
        onClick={() => onOpenChange(false)}
      />
      <dialog
        ref={asideRef}
        aria-label="Right sidebar"
        aria-modal="true"
        data-right-sidebar-panel="true"
        className={cn(
          'absolute inset-y-0 right-0 left-auto m-0 h-full max-h-full min-w-0 max-w-none overflow-hidden border-l border-border bg-diff-bg p-0 text-inherit shadow-2xl shadow-bg/30 transition-transform duration-200 ease-out',
          open ? 'translate-x-0' : 'translate-x-full',
        )}
        data-right-sidebar-shell="true"
        open={open}
        style={{ width: `min(${SHEET_VIEWPORT_WIDTH}, ${String(SHEET_MAX_WIDTH_PX)}px)` }}
        tabIndex={-1}
        onFocus={(event) => {
          const from = event.relatedTarget
          if (from instanceof HTMLElement && !event.currentTarget.contains(from)) {
            enteredFromRef.current = from
          }
        }}
      >
        {children}
      </dialog>
    </div>
  )
}
