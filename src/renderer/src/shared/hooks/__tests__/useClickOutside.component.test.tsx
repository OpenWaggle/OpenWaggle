import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { events, Menu, menu, penPress, Target } from './click-outside-fixtures'

beforeEach(() => {
  events.length = 0
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('a press outside an open menu only closes it', () => {
  it.each([
    ['mouse', '[MouseLeft]'],
    ['touch', '[TouchA]'],
  ])('with a %s, reaches nothing under the pointer', async (_input, keys) => {
    const user = userEvent.setup()
    render(
      <>
        <Target />
        <Menu name="Add" />
      </>,
    )

    await user.pointer({ keys, target: screen.getByRole('button', { name: 'Continue from here' }) })

    expect(menu('Add')).toBeNull()
    expect(events).toEqual([])
  })

  it('with a pen, reaches nothing under the pointer', () => {
    render(
      <>
        <Target />
        <Menu name="Add" />
      </>,
    )

    penPress(screen.getByRole('button', { name: 'Continue from here' }))

    expect(menu('Add')).toBeNull()
    expect(events).toEqual([])
  })

  it('leaves focus where it was, as Escape does', async () => {
    const user = userEvent.setup()
    render(
      <>
        <Target />
        <Menu name="Add" />
      </>,
    )
    screen.getByRole('menuitem', { name: 'Add item' }).focus()

    await user.click(screen.getByRole('button', { name: 'Continue from here' }))

    expect(screen.getByRole('button', { name: 'Continue from here' })).not.toHaveFocus()
  })

  it('on another menu’s trigger, closes the open menu and does not open the other', async () => {
    const user = userEvent.setup()
    render(
      <>
        <Menu name="Add" />
        <Menu name="Model" initiallyOpen={false} />
      </>,
    )

    await user.click(screen.getByRole('button', { name: 'Model trigger' }))

    expect(menu('Add')).toBeNull()
    expect(menu('Model')).toBeNull()
  })

  it('with a right click, closes the menu and opens no context menu under it', async () => {
    const user = userEvent.setup()
    render(
      <>
        <Target />
        <Menu name="Row" portal />
      </>,
    )

    await user.pointer({
      keys: '[MouseRight]',
      target: screen.getByRole('button', { name: 'Continue from here' }),
    })

    expect(menu('Row')).toBeNull()
    expect(events).toEqual([])
  })

  it('swallows only that press: the next one reaches its target', async () => {
    const user = userEvent.setup()
    render(
      <>
        <Target />
        <Menu name="Add" />
      </>,
    )
    const target = screen.getByRole('button', { name: 'Continue from here' })

    await user.click(target)
    await user.click(target)

    expect(events).toContain('Continue from here click')
  })
})

describe('what a press outside leaves alone', () => {
  it('a press inside the menu, whose item runs', async () => {
    const user = userEvent.setup()
    render(<Menu name="Add" />)

    await user.click(screen.getByRole('menuitem', { name: 'Add item' }))

    expect(events).toEqual(['Add item'])
    expect(menu('Add')).not.toBeNull()
  })

  it('a press on the menu’s own trigger, which still toggles it', async () => {
    const user = userEvent.setup()
    render(<Menu name="Add" />)

    await user.click(screen.getByRole('button', { name: 'Add trigger' }))
    expect(menu('Add')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Add trigger' }))
    expect(menu('Add')).not.toBeNull()
  })

  it('wheel scrolling outside the menu', () => {
    render(
      <>
        <Target />
        <Menu name="Add" />
      </>,
    )

    fireEvent.wheel(screen.getByRole('button', { name: 'Continue from here' }), { deltaY: 40 })

    expect(events).toEqual(['Continue from here wheel'])
    expect(menu('Add')).not.toBeNull()
  })

  it('keys, and a click the keyboard makes after a swallowed press', async () => {
    const user = userEvent.setup()
    render(
      <>
        <Target />
        <Menu name="Add" />
      </>,
    )
    const target = screen.getByRole('button', { name: 'Continue from here' })
    await user.click(target)
    target.focus()

    await user.keyboard('{Enter}')

    expect(events).toEqual(['Continue from here keydown', 'Continue from here click'])
  })

  it('a drag that starts inside the menu and ends outside', async () => {
    const user = userEvent.setup()
    render(
      <>
        <Target />
        <Menu name="Add" />
      </>,
    )

    await user.pointer([
      { keys: '[MouseLeft>]', target: screen.getByRole('menuitem', { name: 'Add item' }) },
      { target: screen.getByRole('button', { name: 'Continue from here' }) },
      { keys: '[/MouseLeft]' },
    ])

    expect(menu('Add')).not.toBeNull()
    expect(events).toContain('Continue from here mouseup')
  })

  it('a click a script makes after a swallowed press', async () => {
    const user = userEvent.setup()
    render(
      <>
        <Target />
        <Menu name="Add" />
      </>,
    )
    const target = screen.getByRole('button', { name: 'Continue from here' })
    await user.click(target)

    target.click()

    expect(events).toEqual(['Continue from here click'])
  })

  it('a context menu the keyboard opens after a swallowed press', async () => {
    const user = userEvent.setup()
    render(
      <>
        <Target />
        <Menu name="Add" />
      </>,
    )
    const target = screen.getByRole('button', { name: 'Continue from here' })
    await user.click(target)
    events.length = 0

    fireEvent.keyDown(target, { key: 'ContextMenu' })
    fireEvent.contextMenu(target)

    expect(events).toEqual(['Continue from here keydown', 'Continue from here contextmenu'])
  })

  it('a tap after a touch that became a scroll', async () => {
    const user = userEvent.setup()
    render(
      <>
        <Target />
        <Menu name="Add" />
      </>,
    )
    const target = screen.getByRole('button', { name: 'Continue from here' })

    fireEvent.pointerDown(target, { pointerType: 'touch' })
    fireEvent.pointerCancel(target, { pointerType: 'touch' })
    await user.pointer({ keys: '[TouchA]', target })

    expect(events).toContain('Continue from here click')
  })
})
