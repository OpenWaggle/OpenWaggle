import { fireEvent, screen } from '@testing-library/react'
import { type ReactNode, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Button } from '@/shared/ui/Button'
import { useClickOutside } from '../useClickOutside'

/** A menu as the app builds one: its trigger inside the closing boundary, its panel optionally elsewhere. */
export function Menu({
  name,
  children,
  portal = false,
  initiallyOpen = true,
}: {
  readonly name: string
  readonly children?: ReactNode
  readonly portal?: boolean
  readonly initiallyOpen?: boolean
}) {
  const [open, setOpen] = useState(initiallyOpen)
  const containerRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  useClickOutside(portal ? panelRef : containerRef, () => setOpen(false), open)
  const panel = open ? (
    <div ref={panelRef} role="menu" aria-label={name}>
      <Button variant="unstyled" role="menuitem" onClick={() => events.push(`${name} item`)}>
        {`${name} item`}
      </Button>
      {children}
    </div>
  ) : null
  return (
    <div ref={containerRef}>
      <Button variant="unstyled" onClick={() => setOpen((current) => !current)}>
        {`${name} trigger`}
      </Button>
      {portal && panel ? createPortal(panel, document.body) : panel}
    </div>
  )
}

export const events: string[] = []

/** A control outside every menu that records each event of a press that reaches it. */
export function Target({ label = 'Continue from here' }: { readonly label?: string }) {
  return (
    <Button
      variant="unstyled"
      onPointerDown={() => events.push(`${label} pointerdown`)}
      onPointerUp={() => events.push(`${label} pointerup`)}
      onMouseDown={() => events.push(`${label} mousedown`)}
      onMouseUp={() => events.push(`${label} mouseup`)}
      onClick={() => events.push(`${label} click`)}
      onContextMenu={() => events.push(`${label} contextmenu`)}
      onWheel={() => events.push(`${label} wheel`)}
      onKeyDown={() => events.push(`${label} keydown`)}
    >
      {label}
    </Button>
  )
}

/** A pen press, which user-event has no pointer key for: the events Chromium sends, in order. */
export function penPress(target: Element) {
  fireEvent.pointerDown(target, { pointerType: 'pen', button: 0 })
  fireEvent.mouseDown(target, { button: 0, detail: 1 })
  fireEvent.pointerUp(target, { pointerType: 'pen', button: 0 })
  fireEvent.mouseUp(target, { button: 0, detail: 1 })
  fireEvent.click(target, { button: 0, detail: 1 })
}

export function menu(name: string) {
  return screen.queryByRole('menu', { name })
}
