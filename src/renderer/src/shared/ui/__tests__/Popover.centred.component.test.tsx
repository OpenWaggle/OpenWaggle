import { render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  boxOutsideWindow,
  type FakePanelLayout,
  installFakePanelLayout,
  setWindowSize,
} from '@/test-utils/fake-panel-layout'
import { Button } from '../Button'
import { Popover } from '../Popover'

/** The home screen's project picker: centred under its trigger by a translate (WelcomeScreen). */
function ProjectPicker({ open }: { readonly open: boolean }) {
  return (
    <Popover
      open={open}
      onOpenChange={() => {}}
      placement="bottom-start"
      className="left-1/2 mt-2 w-85 -translate-x-1/2 p-2"
      role="menu"
      trigger={<Button variant="unstyled">Open project picker</Button>}
    >
      <Button variant="unstyled" role="menuitem">
        qa-proj
      </Button>
    </Popover>
  )
}

// The fitted place already counted the translate, which then moved the picker again, half its width
// (170px) to the left.
describe('a centred Popover that is fitted', () => {
  let layout: FakePanelLayout
  beforeEach(() => {
    layout = installFakePanelLayout()
  })
  afterEach(() => {
    vi.restoreAllMocks()
    setWindowSize(1024, 768)
  })

  it('stays centred under its trigger when it opens above it', () => {
    setWindowSize(1200, 800)
    layout.sizePanels(() => true, { width: 340, height: 300 })
    const { rerender } = render(<ProjectPicker open={false} />)
    layout.place(screen.getByRole('button', { name: 'Open project picker' }), {
      left: 500,
      top: 640,
      width: 200,
      height: 40,
    })

    rerender(<ProjectPicker open />)
    const menu = screen.getByRole('menu')

    expect(boxOutsideWindow(menu)).toBeNull()
    // Above the trigger, as there is no room below, and still centred on its middle (600).
    expect(menu.getBoundingClientRect()).toMatchObject({ left: 430, right: 770, bottom: 636 })
  })

  // Measured mid-animation, it is measured again when the animation ends.
  it.each(['animationend', 'transitionend'])('is fitted again on %s', (ended) => {
    setWindowSize(1200, 800)
    layout.sizePanels(() => true, { width: 340, height: 300 })
    const { rerender } = render(<ProjectPicker open={false} />)
    const trigger = screen.getByRole('button', { name: 'Open project picker' })
    layout.place(trigger, { left: 500, top: 100, width: 200, height: 40 })
    rerender(<ProjectPicker open />)
    const menu = screen.getByRole('menu')
    expect(menu.style.getPropertyValue('translate')).toBe('')

    layout.place(trigger, { left: 500, top: 640, width: 200, height: 40 })
    menu.dispatchEvent(new Event(ended))

    expect(boxOutsideWindow(menu)).toBeNull()
    expect(menu.getBoundingClientRect()).toMatchObject({ left: 430, right: 770, bottom: 636 })
  })

  // The events bubble, and a menu item's hover colour ends a transition.
  it.each(['animationend', 'transitionend'])('is not fitted again on an item %s', (ended) => {
    setWindowSize(1200, 800)
    layout.sizePanels(() => true, { width: 340, height: 300 })
    const { rerender } = render(<ProjectPicker open={false} />)
    const trigger = screen.getByRole('button', { name: 'Open project picker' })
    layout.place(trigger, { left: 500, top: 100, width: 200, height: 40 })
    rerender(<ProjectPicker open />)
    const menu = screen.getByRole('menu')

    // Moved without an event the hook watches, so only a new fit would bring it back inside.
    layout.place(trigger, { left: 500, top: 640, width: 200, height: 40 })
    screen.getByRole('menuitem').dispatchEvent(new Event(ended, { bubbles: true }))

    expect(boxOutsideWindow(menu)).not.toBeNull()
  })

  // Once it fits where its classes put it, the centring shift is its own again.
  it('gets its centring shift back when it fits again', () => {
    setWindowSize(1200, 800)
    layout.sizePanels(() => true, { width: 340, height: 300 })
    const { rerender } = render(<ProjectPicker open={false} />)
    const trigger = screen.getByRole('button', { name: 'Open project picker' })
    layout.place(trigger, { left: 500, top: 640, width: 200, height: 40 })
    rerender(<ProjectPicker open />)
    const menu = screen.getByRole('menu')
    expect(menu.style.getPropertyValue('translate')).toBe('none')

    layout.place(trigger, { left: 500, top: 100, width: 200, height: 40 })
    window.dispatchEvent(new Event('resize'))

    expect(menu.style.getPropertyValue('translate')).toBe('')
    expect(menu.style.getPropertyValue('transform')).toBe('')
    expect(menu.getBoundingClientRect()).toMatchObject({ left: 430, right: 770 })
  })
})
