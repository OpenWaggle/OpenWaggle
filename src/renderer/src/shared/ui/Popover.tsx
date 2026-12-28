import { match } from '@openwaggle/ts-match'
import {
  cloneElement,
  isValidElement,
  type KeyboardEventHandler,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useRef,
} from 'react'
import { useEscapeHotkey } from '@/shared/hooks/useEscapeHotkey'
import { useKeepPanelInsideWindow } from '@/shared/hooks/useKeepPanelInsideWindow'
import { useMenuKeyboard } from '@/shared/hooks/useMenuKeyboard'
import { usePopover } from '@/shared/hooks/usePopover'
import {
  type PanelPlacer,
  type PopoverPlacement,
  useTopLayerPopover,
} from '@/shared/hooks/useTopLayerPopover'
import { cn } from '@/shared/lib/cn'

const placementClasses: Record<PopoverPlacement, string> = {
  'top-start': 'bottom-full left-0 mb-1',
  'top-end': 'bottom-full right-0 mb-1',
  'bottom-start': 'top-full left-0 mt-1',
  'bottom-end': 'top-full right-0 mt-1',
  'right-start': 'top-0 left-full ml-2',
}

function resolvePlacementClass(placement: PopoverPlacement | PanelPlacer, escapeClipping: boolean) {
  if (typeof placement === 'function') {
    return escapeClipping ? null : placementClasses['bottom-start']
  }
  return placementClasses[placement]
}

interface PopoverProps {
  /** The trigger element. A ReactNode renders as-is; a render function receives popover state. */
  trigger: React.ReactNode | ((state: { isOpen: boolean; toggle: () => void }) => React.ReactNode)
  /** Dropdown content rendered when open. */
  children: React.ReactNode
  /** Controlled open state. When provided, the component is fully controlled. */
  open?: boolean
  /** Called when the popover wants to change its open state (controlled mode). */
  onOpenChange?: (open: boolean) => void
  /**
   * Dropdown placement relative to the trigger. A panel that would draw past the window's edge, or
   * past an ancestor that clips it, moves to the trigger's other edge or side instead
   * (`useKeepPanelInsideWindow`). Custom `PanelPlacer` functions require `escapeClipping`.
   */
  placement?: PopoverPlacement | PanelPlacer
  /** Keep menus usable inside clipped or scrolling panels through the native top layer. */
  escapeClipping?: boolean
  /** Additional classes for the dropdown panel. */
  className?: string
  /**
   * ARIA role for the dropdown panel.
   *
   * A panel whose children declare `menuitem` or `menuitemradio` needs `menu` here: those roles
   * are only valid inside one, and without it a screen reader does not reliably announce the
   * checked state of a sort option.
   *
   * `menu` also switches on the keyboard model that role promises: arrow keys, Home and End move
   * between items, the panel is a single tab stop, focus enters it on open and returns to the
   * trigger on close. Declaring the role without that model tells a screen reader user to press
   * keys that do nothing, so the two are deliberately not separable.
   */
  role?: 'menu' | 'listbox' | 'dialog'
  /**
   * A `menu` opens on its checked item, the current choice, by default. An action menu that only
   * holds a checked switch opens on its first item instead: on the switch, a short window scrolled
   * the menu to its end.
   */
  focusChecked?: boolean
  /** Accessible name for the panel, such as a menu with grouped items or a picker dialog. */
  ariaLabel?: string
}

function PopoverPanel({
  input,
  children,
}: {
  readonly input: {
    readonly role: PopoverProps['role']
    readonly menuRef: RefObject<HTMLDivElement | null>
    readonly dialogRef: RefObject<HTMLDialogElement | null>
    readonly plainRef: RefObject<HTMLDivElement | null>
    readonly escapeClipping: boolean
    readonly ariaLabel: string | undefined
    readonly className: string
    readonly onKeyDown: KeyboardEventHandler<HTMLDivElement>
  }
  readonly children: ReactNode
}) {
  const popover = input.escapeClipping ? 'manual' : undefined
  // Literal roles keep the keyboard handler paired with the menu semantics it implements.
  return match(input.role)
    .with('menu', () => (
      <div
        ref={input.menuRef}
        popover={popover}
        role="menu"
        aria-label={input.ariaLabel}
        onKeyDown={input.onKeyDown}
        className={input.className}
      >
        {children}
      </div>
    ))
    .with('dialog', () => (
      <dialog
        ref={input.dialogRef}
        popover={popover}
        open
        aria-label={input.ariaLabel}
        className={cn('m-0', input.className)}
      >
        {children}
      </dialog>
    ))
    .with('listbox', undefined, (role) => (
      <div ref={input.plainRef} popover={popover} role={role} className={input.className}>
        {children}
      </div>
    ))
    .exhaustive()
}

/**
 * A clipping-escaping panel goes to the top layer. Any other stays where its classes place it when
 * it fits, and moves inside the window when not.
 */
function usePopoverPanelPlacement(input: {
  readonly open: boolean
  readonly escapeClipping: boolean
  readonly containerRef: RefObject<HTMLDivElement | null>
  readonly panelRef: RefObject<HTMLElement | null>
  readonly placement: PopoverPlacement | PanelPlacer
}) {
  const { open, escapeClipping, containerRef, panelRef, placement } = input
  useTopLayerPopover({ enabled: escapeClipping && open, containerRef, panelRef, placement })
  useKeepPanelInsideWindow({ enabled: !escapeClipping && open, panelRef, anchorRef: containerRef })
}

const FOCUSABLE = 'input:not([disabled]), button:not([disabled]), [tabindex]:not([tabindex="-1"])'

/**
 * An open dialog panel takes focus on its first control and gives it back to what opened it as it
 * closes, by Escape or by a press outside, as a menu does (`useMenuKeyboard`). Only when the panel
 * still held focus: a close after focus moved elsewhere leaves it there.
 */
function useDialogPanelFocus(
  open: boolean,
  isDialog: boolean,
  dialogPanelRef: RefObject<HTMLDialogElement | null>,
  containerRef: RefObject<HTMLDivElement | null>,
) {
  useEffect(() => {
    const panel = dialogPanelRef.current
    if (!open || !isDialog || !panel) return
    const active = document.activeElement instanceof HTMLElement ? document.activeElement : null
    // A dialog shown in the top layer (`escapeClipping`) has already taken focus: Chromium focuses
    // its first control as it shows. What opened it is then the trigger, the container's control
    // outside the panel.
    const restoreFocus =
      !active || active === document.body || panel.contains(active)
        ? ([...(containerRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])].find(
            (control) => !panel.contains(control),
          ) ?? null)
        : active
    panel.querySelector<HTMLElement>(FOCUSABLE)?.focus()
    return () => {
      const focused = document.activeElement
      const panelHeldFocus = !focused || focused === document.body || panel.contains(focused)
      if (panelHeldFocus && restoreFocus?.isConnected) restoreFocus.focus()
    }
  }, [containerRef, dialogPanelRef, isDialog, open])
}

export function Popover({
  trigger,
  children,
  open: controlledOpen,
  onOpenChange,
  placement = 'bottom-start',
  escapeClipping = false,
  className,
  role,
  focusChecked,
  ariaLabel,
}: PopoverProps) {
  const isControlled = controlledOpen !== undefined
  const {
    isOpen: popoverIsOpen,
    close: popoverClose,
    toggle: popoverToggle,
    containerRef,
  } = usePopover({
    onClose: () => onOpenChange?.(false),
    ...(isControlled ? { isActive: controlledOpen } : {}),
  })

  const isOpen = isControlled ? controlledOpen : popoverIsOpen
  const isMenu = role === 'menu'
  const isDialog = role === 'dialog'
  const menuPanelRef = useRef<HTMLDivElement>(null)
  const dialogPanelRef = useRef<HTMLDialogElement>(null)
  const plainPanelRef = useRef<HTMLDivElement>(null)
  const panelRef = isMenu ? menuPanelRef : isDialog ? dialogPanelRef : plainPanelRef
  usePopoverPanelPlacement({ open: isOpen, escapeClipping, containerRef, panelRef, placement })

  function toggle() {
    if (isControlled) {
      onOpenChange?.(!controlledOpen)
    } else {
      popoverToggle()
    }
  }

  const close = useCallback(() => {
    if (isControlled) {
      onOpenChange?.(false)
    } else {
      popoverClose()
    }
  }, [isControlled, onOpenChange, popoverClose])

  const handlePanelKeyDown = useMenuKeyboard({
    enabled: isMenu,
    isOpen,
    panelRef: menuPanelRef,
    onClose: close,
    ...(focusChecked === undefined ? {} : { focusChecked }),
  })

  useEscapeHotkey(close, { enabled: isOpen })

  useDialogPanelFocus(isOpen, isDialog, dialogPanelRef, containerRef)

  /*
   * `no-drag`: Chromium passes `-webkit-app-region` down to descendants, top-layer ones included,
   * so a panel opened from a trigger inside a window drag region (the header's Files button) was a
   * drag region too, and macOS took every click on it as a window drag.
   */
  const panelClass = cn(
    'no-drag absolute z-50 cursor-default rounded-lg border border-border-light bg-bg-secondary shadow-lg',
    resolvePlacementClass(placement, escapeClipping),
    className,
  )

  const triggerNode = typeof trigger === 'function' ? trigger({ isOpen, toggle }) : trigger
  /*
   * A menu trigger has to say so, and say whether it is open.
   *
   * Added here rather than at each call site so every menu reports it, and only when the trigger
   * has not already set them itself.
   */
  const triggerContent =
    (isMenu || isDialog) && isValidElement<React.AriaAttributes>(triggerNode)
      ? cloneElement(triggerNode, {
          'aria-haspopup': triggerNode.props['aria-haspopup'] ?? role,
          'aria-expanded': triggerNode.props['aria-expanded'] ?? isOpen,
        })
      : triggerNode

  return (
    <div ref={containerRef} className="relative">
      {triggerContent}

      {isOpen ? (
        <PopoverPanel
          input={{
            role,
            menuRef: menuPanelRef,
            dialogRef: dialogPanelRef,
            plainRef: plainPanelRef,
            escapeClipping,
            ariaLabel,
            className: panelClass,
            onKeyDown: handlePanelKeyDown,
          }}
        >
          {children}
        </PopoverPanel>
      ) : null}
    </div>
  )
}
