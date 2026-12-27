import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { GitCompare, Globe2, LayoutGrid, Play } from 'lucide-react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RightPanelSurfaceId } from '@/shared/lib/right-panel-surfaces'
import { PanelRail } from '../PanelRail'
import type { RightPanelModel, RightPanelSurfaceEntry } from '../useRightPanelModel'

function entry(
  id: RightPanelSurfaceId,
  icon: typeof LayoutGrid,
  overrides: Partial<RightPanelSurfaceEntry> = {},
) {
  return {
    id,
    title: id,
    description: id,
    glyph: { kind: 'lucide', icon },
    group: 'Workspace',
    shortcutLabel: null,
    disabledReason: null,
    needsLabel: null,
    extension: null,
    pinned: true,
    isNew: false,
    running: false,
    attention: false,
    ...overrides,
  } satisfies RightPanelSurfaceEntry
}

function model(overrides: Partial<RightPanelModel> = {}) {
  const allPanels = entry('all-panels', LayoutGrid, { title: 'All panels', group: null })
  const changes = entry('changes', GitCompare, { title: 'Changes', shortcutLabel: '⌘D' })
  const actions = entry('project-actions', Play, { title: 'Project Actions', running: true })
  const browser = entry('browser', Globe2, {
    title: 'Browser',
    disabledReason: 'Open a project first',
  })
  const result: RightPanelModel = {
    ownerKey: 'session-1',
    sessionKey: 'session-1',
    projectPath: '/repo',
    chatFolder: null,
    chat: false,
    shown: { open: true, shown: 'changes', highlight: 'changes', kind: 'route' },
    surfaces: [allPanels, changes, actions, browser],
    railSurfaces: [changes, actions, browser],
    knownRailIds: ['changes', 'project-actions', 'browser'],
    listedRailIds: ['changes', 'project-actions', 'browser'],
    extensionPanels: [],
    extensionRegistryLoaded: true,
    extensionRegistrySettled: true,
    ...overrides,
  }
  return result
}

function renderRail(input: Partial<RightPanelModel> = {}) {
  const actions = {
    toggleSurface: vi.fn(),
    showSurface: vi.fn(),
    move: vi.fn(),
    unpin: vi.fn(),
    reset: vi.fn(),
  }
  render(<PanelRail model={model(input)} actions={actions} />)
  return actions
}

describe('PanelRail', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('names attention for screen readers, since the dot itself is hidden', () => {
    const hive = entry('hive', Globe2, { title: 'Hive', attention: true })
    renderRail({
      surfaces: [hive],
      railSurfaces: [hive],
      knownRailIds: ['hive'],
      listedRailIds: ['hive'],
    })
    // The Hive's dot means only Needs you (issue 380).
    expect(screen.getByRole('button', { name: 'Hive · needs you' })).toBeVisible()
  })

  it('shows Workers running on the Hive dot, and lets Needs you win the dot', () => {
    const running = entry('hive', Globe2, { title: 'Hive', running: true })
    const { unmount } = render(
      <PanelRail
        model={model({
          surfaces: [running],
          railSurfaces: [running],
          knownRailIds: ['hive'],
          listedRailIds: ['hive'],
        })}
        actions={{
          showSurface: vi.fn(),
          toggleSurface: vi.fn(),
          move: vi.fn(),
          unpin: vi.fn(),
          reset: vi.fn(),
        }}
      />,
    )
    const runningButton = screen.getByRole('button', { name: 'Hive · Workers running' })
    expect(runningButton.querySelector('.bg-success')).not.toBeNull()
    unmount()

    const both = entry('hive', Globe2, { title: 'Hive', running: true, attention: true })
    renderRail({
      surfaces: [both],
      railSurfaces: [both],
      knownRailIds: ['hive'],
      listedRailIds: ['hive'],
    })
    const button = screen.getByRole('button', { name: 'Hive · Workers running · needs you' })
    expect(button.querySelector('.bg-warning')).not.toBeNull()
    expect(button.querySelector('.bg-success')).toBeNull()
  })

  it('lists All panels first, marks the shown surface and names shortcuts and reasons', () => {
    renderRail()
    const rail = screen.getByRole('navigation', { name: 'Panels' })
    const buttons = within(rail).getAllByRole('button')
    expect(buttons.map((button) => button.getAttribute('data-rail-surface'))).toEqual([
      'all-panels',
      'changes',
      'project-actions',
      'browser',
    ])
    expect(within(rail).getByRole('button', { name: 'Changes (⌘D)' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(within(rail).getByRole('button', { name: 'Project Actions · running' })).toBeVisible()
    const browser = within(rail).getByRole('button', { name: 'Browser' })
    expect(browser).toHaveAttribute('aria-disabled', 'true')
    expect(browser).toHaveAccessibleDescription('Open a project first')
  })

  it('toggles a surface on click and reorders with Alt+Arrow keys', () => {
    const actions = renderRail()
    fireEvent.click(screen.getByRole('button', { name: 'Changes (⌘D)' }))
    expect(actions.toggleSurface).toHaveBeenCalledWith('changes')

    fireEvent.keyDown(screen.getByRole('button', { name: 'Project Actions · running' }), {
      key: 'ArrowUp',
      altKey: true,
    })
    expect(actions.move).toHaveBeenCalledWith('project-actions', { type: 'up' })
  })

  it('picks an icon up only after a press and hold, and the drop does not open it', () => {
    const actions = renderRail()
    const actionsButton = screen.getByRole('button', { name: 'Project Actions · running' })
    const changesButton = screen.getByRole('button', { name: 'Changes (⌘D)' })
    vi.spyOn(changesButton, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 40, 32, 32))
    vi.spyOn(actionsButton, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 74, 32, 32))
    actionsButton.setPointerCapture = vi.fn()

    fireEvent.pointerDown(actionsButton, { button: 0, clientY: 90, pointerId: 1 })
    act(() => {
      vi.advanceTimersByTime(400)
    })
    fireEvent.pointerMove(actionsButton, { clientY: 45, pointerId: 1 })
    fireEvent.pointerUp(actionsButton, { clientY: 45, pointerId: 1 })
    fireEvent.click(actionsButton)

    expect(actions.move).toHaveBeenCalledWith('project-actions', {
      type: 'before',
      target: 'changes',
    })
    expect(actions.toggleSurface).not.toHaveBeenCalled()
  })

  it('treats a short press as a click', () => {
    const actions = renderRail()
    const button = screen.getByRole('button', { name: 'Changes (⌘D)' })
    fireEvent.pointerDown(button, { button: 0, clientY: 50, pointerId: 1 })
    act(() => {
      vi.advanceTimersByTime(100)
    })
    fireEvent.pointerUp(button, { clientY: 50, pointerId: 1 })
    fireEvent.click(button)
    expect(actions.move).not.toHaveBeenCalled()
    expect(actions.toggleSurface).toHaveBeenCalledWith('changes')
  })

  it('offers reorder, unpin, All panels and reset from the right-click menu', () => {
    const actions = renderRail()
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Changes (⌘D)' }), {
      clientX: 10,
      clientY: 10,
    })
    const menu = screen.getByRole('menu', { name: 'Changes options' })
    // Move up is disabled for the first icon, so the menu opens on the next action.
    expect(document.activeElement).toHaveAccessibleName(/^Move down/)
    expect(within(menu).getByRole('menuitem', { name: /^Move up/ })).toBeDisabled()
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Remove from rail' }))
    expect(actions.unpin).toHaveBeenCalledWith('changes')

    fireEvent.contextMenu(screen.getByRole('button', { name: 'Changes (⌘D)' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'All panels' }))
    expect(actions.showSurface).toHaveBeenCalledWith('all-panels')
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Changes (⌘D)' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Reset rail' }))
    expect(actions.reset).toHaveBeenCalledOnce()
    expect(document.activeElement).toHaveAttribute('data-rail-surface', 'all-panels')
    expect(
      screen.queryByRole('menuitemcheckbox', { name: 'Keep rail visible when panel is closed' }),
    ).not.toBeInTheDocument()
  })
  it('keeps focus on an icon moved with the keyboard, or on All panels once it leaves the rail', () => {
    const actions = {
      toggleSurface: vi.fn(),
      showSurface: vi.fn(),
      move: vi.fn(),
      unpin: vi.fn(),
      reset: vi.fn(),
    }
    const initial = model()
    const [changes, projectActions, browser] = initial.railSurfaces
    if (!changes || !projectActions || !browser) throw new Error('fixture rail is incomplete')
    const { rerender } = render(<PanelRail model={initial} actions={actions} />)
    const moved = screen.getByRole('button', { name: 'Changes (⌘D)' })
    moved.focus()
    fireEvent.keyDown(moved, { key: 'ArrowDown', altKey: true })
    expect(actions.move).toHaveBeenCalledWith('changes', { type: 'down' })
    rerender(
      <PanelRail
        model={{ ...initial, railSurfaces: [projectActions, changes, browser] }}
        actions={actions}
      />,
    )
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Changes (⌘D)' }))

    fireEvent.keyDown(screen.getByRole('button', { name: 'Changes (⌘D)' }), {
      key: 'ArrowDown',
      altKey: true,
    })
    rerender(
      <PanelRail
        model={{ ...initial, railSurfaces: [projectActions, browser] }}
        actions={actions}
      />,
    )
    expect(document.activeElement).toHaveAttribute('data-rail-surface', 'all-panels')
  })

  it('returns focus to the icon when its menu closes', () => {
    renderRail()
    const changes = screen.getByRole('button', { name: 'Changes (⌘D)' })
    fireEvent.contextMenu(changes, { clientX: 10, clientY: 10 })
    fireEvent.keyDown(screen.getByRole('menu', { name: 'Changes options' }), { key: 'Escape' })
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(document.activeElement).toBe(changes)
  })

  it('cancels a drag with Escape or pointercancel without swallowing the next click', () => {
    const actions = renderRail()
    const button = screen.getByRole('button', { name: 'Project Actions · running' })
    button.setPointerCapture = vi.fn()

    fireEvent.pointerDown(button, { button: 0, clientY: 90, pointerId: 1 })
    act(() => {
      vi.advanceTimersByTime(400)
    })
    fireEvent.keyDown(window, { key: 'Escape' })
    fireEvent.pointerUp(button, { clientY: 45, pointerId: 1 })
    // The press that Escape cancelled still ends in a click, which must not open the icon.
    fireEvent.click(button)
    expect(actions.move).not.toHaveBeenCalled()
    expect(actions.toggleSurface).not.toHaveBeenCalled()

    fireEvent.pointerDown(button, { button: 0, clientY: 90, pointerId: 2 })
    act(() => {
      vi.advanceTimersByTime(400)
    })
    fireEvent.pointerCancel(button, { pointerId: 2 })
    fireEvent.click(button)
    expect(actions.toggleSurface).toHaveBeenCalledWith('project-actions')
  })

  it('does not pick up an icon when the press ends before the hold completes', () => {
    const actions = renderRail()
    const button = screen.getByRole('button', { name: 'Project Actions · running' })
    button.setPointerCapture = vi.fn(() => {
      throw new DOMException('No active pointer', 'NotFoundError')
    })
    fireEvent.pointerDown(button, { button: 0, clientY: 90, pointerId: 1 })
    expect(() => act(() => vi.advanceTimersByTime(400))).not.toThrow()
    fireEvent.click(button)
    expect(actions.toggleSurface).toHaveBeenCalledWith('project-actions')
  })
})
