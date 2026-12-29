import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SIDEBAR_PAGE_IDS, type SidebarPageId } from '@/shared/lib/sidebar-pages'
import { useSidebarViewStore } from '../../state/sidebar-view-store'
import { SidebarPagesSection } from '../SidebarPagesSection'
import {
  LAYOUT,
  makeDataTransfer,
  moreRow,
  openMore,
  pageOrder,
  row,
} from './sidebar-pages.test-utils'

const { navigateMock } = vi.hoisted(() => ({ navigateMock: vi.fn() }))

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => navigateMock,
  useRouterState: (options: {
    readonly select: (state: { readonly location: { readonly pathname: string } }) => string
  }) => options.select({ location: { pathname: '/' } }),
}))

vi.mock('@/features/usage-cost', () => ({
  useTodaySpend: () => null,
  usePrefetchUsageCostPage: () => () => {},
}))
vi.mock('@/features/scheduled-tasks', () => ({ useScheduledTasksNeedAttention: () => false }))
vi.mock('@/features/pull-requests', () => ({
  PullRequestsSidebarFigure: () => null,
  usePullRequestsPagePrefetchIntent: () => ({}),
}))

beforeEach(() => {
  navigateMock.mockReset()
  useSidebarViewStore.setState({ pageOrder: SIDEBAR_PAGE_IDS, pagesFolded: false })
})

const more = () => {
  const element = moreRow()
  if (!element) throw new Error('No More row')
  return element
}
const menuItem = (menu: HTMLElement, page: SidebarPageId) => {
  const item = within(menu)
    .getAllByRole('menuitem')
    .find((element) => element.getAttribute('data-page') === page)
  if (!item) throw new Error(`No menu item for ${page}`)
  return item
}
/** A pointer click: `detail` 1, as Chromium sends it. A key's click has 0. */
const pointerClick = { detail: 1 }

describe('dragging among the shown rows (ADR 0093, decision 4)', () => {
  it('moves a dragged row to the row it is dropped on, and the drag does not open the page', () => {
    render(<SidebarPagesSection layout={LAYOUT} />)
    const dataTransfer = makeDataTransfer()

    fireEvent.dragStart(row('archived'), { dataTransfer })
    expect(row('archived')).toHaveAttribute('data-dragging', 'true')
    fireEvent.dragOver(row('memory'), { dataTransfer })
    fireEvent.drop(row('memory'), { dataTransfer })
    fireEvent.dragEnd(row('archived'), { dataTransfer })
    fireEvent.click(row('archived'), pointerClick)

    expect(pageOrder().slice(0, 5)).toEqual([
      'pull-requests',
      'scheduled',
      'archived',
      'memory',
      'usage',
    ])
    expect(row('memory')).not.toHaveAttribute('data-drop-target')
    expect(row('archived')).not.toHaveAttribute('data-dragging')
    expect(navigateMock).not.toHaveBeenCalled()

    // The next press is a click again.
    fireEvent.pointerDown(row('archived'))
    fireEvent.click(row('archived'), pointerClick)
    expect(navigateMock).toHaveBeenCalledWith({ to: '/pages/$page', params: { page: 'archived' } })
  })

  it('draws the drop line on the edge the row lands on', () => {
    render(<SidebarPagesSection layout={LAYOUT} />)
    const down = makeDataTransfer()

    // From above, Memory lands after Archived items.
    fireEvent.dragStart(row('memory'), { dataTransfer: down })
    fireEvent.dragOver(row('archived'), { dataTransfer: down })
    expect(row('archived')).toHaveAttribute('data-drop-target', 'after')
    expect(row('archived').className).toContain(
      'data-[drop-target=after]:shadow-[inset_0_-2px_0_var(--color-accent)]',
    )
    fireEvent.dragLeave(row('archived'), { dataTransfer: down })
    // Over itself there is no line.
    fireEvent.dragOver(row('memory'), { dataTransfer: down })
    expect(row('memory')).not.toHaveAttribute('data-drop-target')
    fireEvent.drop(row('archived'), { dataTransfer: down })
    expect(pageOrder().slice(0, 5)).toEqual([
      'pull-requests',
      'scheduled',
      'usage',
      'archived',
      'memory',
    ])

    // From below, Memory lands before Scheduled tasks.
    const up = makeDataTransfer()
    fireEvent.dragStart(row('memory'), { dataTransfer: up })
    fireEvent.dragOver(row('scheduled'), { dataTransfer: up })
    expect(row('scheduled')).toHaveAttribute('data-drop-target', 'before')
    fireEvent.drop(row('scheduled'), { dataTransfer: up })
    expect(pageOrder().slice(0, 3)).toEqual(['pull-requests', 'memory', 'scheduled'])
  })

  it('ignores a drag that carries no page', () => {
    render(<SidebarPagesSection layout={LAYOUT} />)
    const dataTransfer = makeDataTransfer()
    dataTransfer.setData('text/plain', 'memory')

    fireEvent.dragOver(row('scheduled'), { dataTransfer })
    fireEvent.dragOver(more(), { dataTransfer })
    fireEvent.drop(row('scheduled'), { dataTransfer })
    fireEvent.drop(more(), { dataTransfer })

    expect(row('scheduled')).not.toHaveAttribute('data-drop-target')
    expect(more()).not.toHaveAttribute('data-drop-target')
    expect(pageOrder()).toEqual(SIDEBAR_PAGE_IDS)
  })
})

describe('dragging into and out of More (ADR 0093, decision 4)', () => {
  it('puts a shown row dropped on More behind it, first, and brings the first one up', () => {
    render(<SidebarPagesSection layout={LAYOUT} />)
    const dataTransfer = makeDataTransfer()

    fireEvent.dragStart(row('scheduled'), { dataTransfer })
    fireEvent.dragOver(more(), { dataTransfer })
    expect(more()).toHaveAttribute('data-drop-target', 'into')
    fireEvent.drop(more(), { dataTransfer })

    expect(pageOrder()).toEqual([
      'pull-requests',
      'memory',
      'usage',
      'archived',
      'skills',
      'scheduled',
      'agents',
      'extensions',
      'mcp',
      'waggle',
    ])
    expect(more()).not.toHaveAttribute('data-drop-target')
    expect(row('skills')).toBeTruthy()
    expect(screen.getByRole('status')).toHaveTextContent('Scheduled tasks, 6 of 10, in More')
  })

  it('drags a More item onto a shown row, which pushes the last shown row into More', () => {
    render(<SidebarPagesSection layout={LAYOUT} />)
    const dataTransfer = makeDataTransfer()
    const menu = openMore()

    // Only the pages drag; Arrange pages… does not.
    expect(menuItem(menu, 'mcp')).toHaveAttribute('draggable', 'true')
    expect(within(menu).getByRole('menuitem', { name: 'Arrange pages…' })).not.toHaveAttribute(
      'draggable',
    )

    fireEvent.pointerDown(menuItem(menu, 'mcp'))
    fireEvent.dragStart(menuItem(menu, 'mcp'), { dataTransfer })
    fireEvent.dragOver(row('memory'), { dataTransfer })
    // The menu stays open while its item is dragged, and More takes no page from itself.
    expect(screen.getByRole('menu', { name: 'More pages' })).toBe(menu)
    expect(row('memory')).toHaveAttribute('data-drop-target', 'before')
    fireEvent.dragOver(more(), { dataTransfer })
    expect(more()).not.toHaveAttribute('data-drop-target')
    fireEvent.drop(row('memory'), { dataTransfer })

    expect(pageOrder()).toEqual([
      'pull-requests',
      'scheduled',
      'mcp',
      'memory',
      'usage',
      'archived',
      'skills',
      'agents',
      'extensions',
      'waggle',
    ])
    expect(screen.queryByRole('menu', { name: 'More pages' })).toBeNull()
    expect(navigateMock).not.toHaveBeenCalled()
  })

  it('closes the menu when an item’s drag ends without a drop, and the item does not open', () => {
    render(<SidebarPagesSection layout={LAYOUT} />)
    const dataTransfer = makeDataTransfer()
    const menu = openMore()

    fireEvent.dragStart(menuItem(menu, 'agents'), { dataTransfer })
    fireEvent.click(menuItem(menu, 'agents'), pointerClick)
    expect(navigateMock).not.toHaveBeenCalled()
    fireEvent.dragEnd(menuItem(menu, 'agents'), { dataTransfer })

    expect(screen.queryByRole('menu', { name: 'More pages' })).toBeNull()
    expect(pageOrder()).toEqual(SIDEBAR_PAGE_IDS)
  })
})
