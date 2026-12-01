import { SessionNodeId } from '@shared/types/brand'
import type { SessionNode } from '@shared/types/session'
import { act, fireEvent, render, renderHook, waitFor } from '@testing-library/react'
import { type RefObject, useRef } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Button } from '@/shared/ui/Button'
import { RightSidebarAutoFocusContext } from '@/shared/ui/right-sidebar-auto-focus'
import { node, visibleRows } from '../../lib/__tests__/session-tree-test-fixtures'
import { useSessionTreeFilterMode } from '../useSessionTreeFilterMode'
import { useSessionTreeFocusSync } from '../useSessionTreeFocusSync'
import { useSessionTreeKeyboardControls } from '../useSessionTreeKeyboardControls'
import { useSessionTreeScrollControls } from '../useSessionTreeScrollControls'

const hookMocks = vi.hoisted(() => ({
  getPiTreeFilterMode: vi.fn(),
  setPiTreeFilterMode: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    getPiTreeFilterMode: hookMocks.getPiTreeFilterMode,
    setPiTreeFilterMode: hookMocks.setPiTreeFilterMode,
  },
}))

function focusHarnessNodes() {
  return [node({ id: 'root', depth: 0, order: 1 })] satisfies readonly SessionNode[]
}

function FocusHarness() {
  const rowRefs = useRef(new Map<string, HTMLButtonElement>())
  const treeRowsRef = useRef<HTMLDivElement>(null)
  const nodes = focusHarnessNodes()
  useSessionTreeFocusSync({
    clampedFocusIndex: 0,
    rowRefs,
    treeRowsRef,
    visibleNodes: nodes,
  })
  return (
    <div ref={treeRowsRef}>
      <Button
        variant="unstyled"
        type="button"
        ref={(element) => {
          if (element) rowRefs.current.set('root', element)
        }}
      >
        Root row
      </Button>
    </div>
  )
}

function setScrollMetrics(
  element: HTMLElement,
  metrics: {
    readonly scrollHeight: number
    readonly clientHeight: number
    readonly scrollTop: number
  },
) {
  Object.defineProperty(element, 'scrollHeight', {
    configurable: true,
    value: metrics.scrollHeight,
  })
  Object.defineProperty(element, 'clientHeight', {
    configurable: true,
    value: metrics.clientHeight,
  })
  Object.defineProperty(element, 'scrollTop', {
    configurable: true,
    writable: true,
    value: metrics.scrollTop,
  })
}

function attachScrollContainer(ref: RefObject<HTMLDivElement | null>, element: HTMLDivElement) {
  Object.defineProperty(ref, 'current', { configurable: true, value: element })
}

describe('Session Tree hooks', () => {
  beforeEach(() => {
    hookMocks.getPiTreeFilterMode.mockReset()
    hookMocks.setPiTreeFilterMode.mockReset()
  })

  it('loads, validates, and persists the Pi Session Tree filter mode', async () => {
    hookMocks.getPiTreeFilterMode.mockResolvedValue('all')
    hookMocks.setPiTreeFilterMode.mockResolvedValue(undefined)
    const showToast = vi.fn()
    const { result } = renderHook(() => useSessionTreeFilterMode('/repo', showToast))

    await waitFor(() => expect(result.current.filterMode).toBe('all'))
    act(() => result.current.updateFilterMode('invalid'))
    act(() => result.current.updateFilterMode('default'))

    expect(result.current.filterMode).toBe('default')
    expect(hookMocks.setPiTreeFilterMode).toHaveBeenCalledWith('default', '/repo')
    expect(showToast).not.toHaveBeenCalled()
  })

  it('shows a toast when the persisted filter cannot be loaded', async () => {
    hookMocks.getPiTreeFilterMode.mockRejectedValue(new Error('disk unavailable'))
    const showToast = vi.fn()

    renderHook(() => useSessionTreeFilterMode('/repo', showToast))

    await waitFor(() =>
      expect(showToast).toHaveBeenCalledWith(
        'Failed to load Session Tree filter: disk unavailable',
      ),
    )
  })

  it('focuses the active visible row when the tree first mounts', () => {
    render(<FocusHarness />)

    expect(document.activeElement).toHaveTextContent('Root row')
  })

  it('leaves focus in the Message input when a Session switch brings the tree in', () => {
    const view = render(<textarea aria-label="Message" />)
    const message = view.getByRole('textbox', { name: 'Message' })
    message.focus()

    view.rerender(
      <>
        <textarea aria-label="Message" />
        <RightSidebarAutoFocusContext value={false}>
          <FocusHarness />
        </RightSidebarAutoFocusContext>
      </>,
    )

    expect(message).toHaveFocus()
  })

  it('registers keyboard controls for focus, selection, expansion, collapse, and close', () => {
    const rows = visibleRows({
      nodes: [
        node({ id: 'root', depth: 0, order: 1 }),
        node({ id: 'child', parentId: 'root', depth: 1, order: 2 }),
      ],
      expandedNodeIds: ['root'],
    })
    const onClose = vi.fn()
    const onFocusIndex = vi.fn()
    const onSelectNode = vi.fn()
    const onToggleNodeExpanded = vi.fn()

    renderHook(() =>
      useSessionTreeKeyboardControls({
        clampedFocusIndex: 0,
        focusIndex: 0,
        rowExpandedNodeIds: [SessionNodeId('root')],
        visibleRows: rows,
        onClose,
        onFocusIndex,
        onSelectNode,
        onToggleNodeExpanded,
      }),
    )

    fireEvent.keyDown(document, { key: 'ArrowDown' })
    fireEvent.keyDown(document, { key: 'Enter' })
    fireEvent.keyDown(document, { key: 'ArrowRight' })
    fireEvent.keyDown(document, { key: 'ArrowLeft' })
    fireEvent.keyDown(document, { key: 'Escape' })

    expect(onFocusIndex).toHaveBeenCalledWith(1)
    expect(onSelectNode).toHaveBeenCalledWith(rows[0]?.node)
    expect(onToggleNodeExpanded).toHaveBeenCalledWith(rows[0])
    expect(onClose).toHaveBeenCalledOnce()
  })

  /*
   * A focused row is a button inside the panel. TanStack Hotkeys 0.13 leaves Enter to a focused
   * button and the arrows to an ARIA tree, menu or grid around it, and 0.31 leaves Escape to a
   * focused dialog or menu: the panel's keys must still reach the tree.
   */
  it('drives the tree from a focused row button and skips only the filter field', () => {
    const rows = visibleRows({
      nodes: [
        node({ id: 'root', depth: 0, order: 1 }),
        node({ id: 'child', parentId: 'root', depth: 1, order: 2 }),
      ],
      expandedNodeIds: ['root'],
    })
    const onClose = vi.fn()
    const onFocusIndex = vi.fn()
    const onSelectNode = vi.fn()
    function Panel() {
      useSessionTreeKeyboardControls({
        clampedFocusIndex: 0,
        focusIndex: 0,
        rowExpandedNodeIds: [SessionNodeId('root')],
        visibleRows: rows,
        onClose,
        onFocusIndex,
        onSelectNode,
        onToggleNodeExpanded: vi.fn(),
      })
      return (
        <div role="dialog" aria-label="Session Tree">
          <input aria-label="Search Session Tree nodes" />
          <div role="tree" aria-label="Nodes">
            <Button variant="unstyled" type="button" role="treeitem" aria-selected="false">
              Root row
            </Button>
          </div>
        </div>
      )
    }
    const view = render(<Panel />)
    const press = (target: HTMLElement, key: string) => {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
      act(() => {
        target.focus()
        target.dispatchEvent(event)
      })
      return event
    }
    const row = view.getByRole('treeitem', { name: 'Root row' })
    const filter = view.getByRole('textbox', { name: 'Search Session Tree nodes' })

    const enter = press(row, 'Enter')
    press(row, 'ArrowDown')
    expect(onSelectNode).toHaveBeenCalledWith(rows[0]?.node)
    expect(enter.defaultPrevented).toBe(true)
    expect(onFocusIndex).toHaveBeenCalledWith(1)

    press(filter, 'ArrowDown')
    press(filter, 'Enter')
    expect(onFocusIndex).toHaveBeenCalledOnce()
    expect(onSelectNode).toHaveBeenCalledOnce()

    press(filter, 'Escape')
    press(row, 'Escape')
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('shows and hides the scroll-to-bottom affordance based on tree scroll position', () => {
    const { result } = renderHook(() => useSessionTreeScrollControls())
    const element = document.createElement('div')
    attachScrollContainer(result.current.scrollContainerRef, element)
    setScrollMetrics(element, { scrollHeight: 400, clientHeight: 100, scrollTop: 0 })

    act(() => result.current.syncTreeScrollButtonVisibility())
    expect(result.current.showTreeScrollToBottom).toBe(true)

    act(() => result.current.scrollToTreeBottom())
    expect(result.current.showTreeScrollToBottom).toBe(false)
  })
})
