import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { SIDEBAR_PAGE_IDS, type SidebarPageId } from '@/shared/lib/sidebar-pages'
import { installModalDialogStub } from '@/test-utils/modal-dialog'
import type { SidebarSectionLayout } from '../../lib/sidebar-section-layout'
import { useSidebarViewStore } from '../../state/sidebar-view-store'
import { SidebarPagesSection } from '../SidebarPagesSection'

const { figures, navigateMock } = vi.hoisted(() => {
  const initial: { todaySpend: string | null; needsAttention: boolean } = {
    todaySpend: null,
    needsAttention: false,
  }
  return { figures: initial, navigateMock: vi.fn() }
})

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => navigateMock,
  useRouterState: (options: {
    readonly select: (state: { readonly location: { readonly pathname: string } }) => string
  }) => options.select({ location: { pathname: '/' } }),
}))

vi.mock('@/features/usage-cost', () => ({ useTodaySpend: () => figures.todaySpend }))
vi.mock('@/features/scheduled-tasks', () => ({
  useScheduledTasksNeedAttention: () => figures.needsAttention,
}))

const LAYOUT: SidebarSectionLayout = {
  pagesShown: 5,
  pagesMore: true,
  pagesFolded: false,
  pagesFoldedForSpace: false,
  pinnedRows: 0,
  chatsBodyPx: 0,
  chatsHeightLimitPx: null,
}

/** The order with `pages` moved to the end, behind More. */
function orderWithLast(pages: readonly SidebarPageId[]) {
  return [...SIDEBAR_PAGE_IDS.filter((page) => !pages.includes(page)), ...pages]
}

const row = (page: SidebarPageId) => {
  const element = document.querySelector<HTMLElement>(
    `[data-qa="sidebar-page-row"][data-page="${page}"]`,
  )
  if (!element) throw new Error(`No row for ${page}`)
  return element
}
const pageOrder = () => useSidebarViewStore.getState().pageOrder
const moreRow = () => document.querySelector<HTMLElement>('[data-qa="sidebar-pages-more"]')
const openMore = () => {
  const more = moreRow()
  if (!more) throw new Error('No More row')
  fireEvent.click(more)
  return screen.getByRole('menu', { name: 'More pages' })
}

/** A DataTransfer stand-in with `types`, which jsdom does not implement. */
function makeDataTransfer() {
  const store = new Map<string, string>()
  return {
    effectAllowed: 'none',
    get types() {
      return [...store.keys()]
    },
    setData: (format: string, value: string) => store.set(format, value),
    getData: (format: string) => store.get(format) ?? '',
  }
}

beforeAll(installModalDialogStub)

beforeEach(() => {
  figures.todaySpend = null
  figures.needsAttention = false
  navigateMock.mockReset()
  useSidebarViewStore.setState({ pageOrder: SIDEBAR_PAGE_IDS, pagesFolded: false })
})

describe('page row figures (ADR 0090, decision 7)', () => {
  it('shows today’s spend after Usage & Cost and the dot on Scheduled tasks', () => {
    figures.todaySpend = '$41.80'
    figures.needsAttention = true
    render(<SidebarPagesSection layout={LAYOUT} />)

    const usage = screen.getByRole('button', { name: 'Usage & Cost, $41.80 today' })
    expect(usage).toBe(row('usage'))
    expect(within(usage).getByText('$41.80')).toHaveClass('tabular-nums')
    expect(within(row('scheduled')).getByRole('img', { name: 'Needs attention' })).toHaveClass(
      'bg-warning',
    )
    // Scheduled tasks is shown, so More carries no dot.
    expect(moreRow()).toHaveAccessibleName('More pages, 4')
    expect(within(moreRow() ?? document.body).queryByRole('img')).toBeNull()
  })

  it('shows nothing while the spend is unknown or zero and no task needs attention', () => {
    render(<SidebarPagesSection layout={LAYOUT} />)

    expect(row('usage')).toHaveAccessibleName('Usage & Cost')
    expect(document.querySelector('[data-qa="sidebar-page-spend"]')).toBeNull()
    expect(screen.queryByRole('img', { name: 'Needs attention' })).toBeNull()
  })

  it('keeps both figures in the More menu, and puts the dot on the More row', () => {
    figures.todaySpend = '$41.80'
    figures.needsAttention = true
    useSidebarViewStore.setState({ pageOrder: orderWithLast(['usage', 'scheduled']) })
    render(<SidebarPagesSection layout={LAYOUT} />)

    const more = moreRow()
    expect(more).toHaveAccessibleName('More pages, 4, Scheduled tasks needs attention')
    expect(within(more ?? document.body).getByRole('img', { name: 'Needs attention' })).toBeTruthy()

    const menu = openMore()
    expect(within(menu).getByRole('menuitem', { name: 'Usage & Cost, $41.80 today' })).toBeTruthy()
    const scheduled = within(menu)
      .getAllByRole('menuitem')
      .find((item) => item.getAttribute('data-page') === 'scheduled')
    expect(
      within(scheduled ?? document.body).getByRole('img', { name: 'Needs attention' }),
    ).toBeTruthy()
  })
})

describe('reordering page rows (ADR 0090, decision 4)', () => {
  it('moves a dragged row to the row it is dropped on, and the drag does not open the page', () => {
    render(<SidebarPagesSection layout={LAYOUT} />)
    const dataTransfer = makeDataTransfer()

    fireEvent.dragStart(row('skills'), { dataTransfer })
    expect(row('skills')).toHaveAttribute('data-dragging', 'true')
    fireEvent.dragOver(row('memory'), { dataTransfer })
    expect(row('memory')).toHaveAttribute('data-drop-target', 'true')
    fireEvent.drop(row('memory'), { dataTransfer })
    fireEvent.dragEnd(row('skills'), { dataTransfer })
    fireEvent.click(row('skills'))

    expect(pageOrder().slice(0, 5)).toEqual(['scheduled', 'skills', 'memory', 'usage', 'archived'])
    expect(row('memory')).not.toHaveAttribute('data-drop-target')
    expect(navigateMock).not.toHaveBeenCalled()

    // The next press is a click again.
    fireEvent.pointerDown(row('skills'))
    fireEvent.click(row('skills'))
    expect(navigateMock).toHaveBeenCalledWith({ to: '/pages/$page', params: { page: 'skills' } })
  })

  it('ignores a drag that carries no page', () => {
    render(<SidebarPagesSection layout={LAYOUT} />)
    const dataTransfer = makeDataTransfer()
    dataTransfer.setData('text/plain', 'memory')

    fireEvent.dragOver(row('scheduled'), { dataTransfer })
    fireEvent.drop(row('scheduled'), { dataTransfer })

    expect(row('scheduled')).not.toHaveAttribute('data-drop-target')
    expect(pageOrder()).toEqual(SIDEBAR_PAGE_IDS)
  })

  it('moves the focused row with Alt+ArrowUp and Alt+ArrowDown, keeping focus and announcing', () => {
    render(<SidebarPagesSection layout={LAYOUT} />)

    act(() => row('memory').focus())
    fireEvent.keyDown(row('memory'), { key: 'ArrowUp', altKey: true })

    expect(pageOrder().slice(0, 2)).toEqual(['memory', 'scheduled'])
    expect(row('memory')).toHaveFocus()
    expect(screen.getByRole('status')).toHaveTextContent('Memory, 1 of 9')

    // The ends of the shown rows stop it: More is ordered from Arrange pages.
    fireEvent.keyDown(row('memory'), { key: 'ArrowUp', altKey: true })
    fireEvent.keyDown(row('skills'), { key: 'ArrowDown', altKey: true })
    expect(pageOrder()).toEqual(['memory', 'scheduled', ...SIDEBAR_PAGE_IDS.slice(2)])

    fireEvent.keyDown(row('memory'), { key: 'ArrowDown', altKey: true })
    expect(pageOrder()).toEqual(SIDEBAR_PAGE_IDS)
    expect(row('memory')).toHaveFocus()
  })
})

describe('Arrange pages (ADR 0090, decision 4)', () => {
  function openArrange() {
    const menu = openMore()
    const items = within(menu).getAllByRole('menuitem')
    const arrange = items.at(-1)
    expect(arrange).toHaveTextContent('Arrange pages…')
    fireEvent.click(arrange ?? document.body)
    return screen.getByRole('dialog', { name: 'Arrange pages' })
  }
  const button = (name: string) => screen.getByRole('button', { name })
  /** A click as Chromium gives it: the button takes focus, then the click lands. */
  const press = (name: string) => {
    act(() => button(name).focus())
    fireEvent.click(button(name))
  }

  it('lists every page in order with the line after the fifth, and disables the ends', () => {
    render(<SidebarPagesSection layout={LAYOUT} />)
    const dialog = openArrange()

    const rows = [...dialog.querySelectorAll('[data-qa="sidebar-arrange-page"]')]
    expect(rows.map((item) => item.getAttribute('data-page'))).toEqual(SIDEBAR_PAGE_IDS)
    const divider = dialog.querySelector('[data-qa="sidebar-arrange-pages-divider"]')
    expect(divider).toHaveTextContent('Pages above show in the sidebar. Pages below are in More.')
    // It leads the sixth row, so the list stays nine items.
    expect(rows[5]?.firstElementChild).toBe(divider)
    expect(button('Move Scheduled tasks up')).toBeDisabled()
    expect(button('Move Scheduled tasks down')).toBeEnabled()
    expect(button('Move Waggle Mode up')).toBeEnabled()
    expect(button('Move Waggle Mode down')).toBeDisabled()
  })

  it('applies each move at once, keeps focus on the pressed button and announces it', () => {
    render(<SidebarPagesSection layout={LAYOUT} />)
    const dialog = openArrange()
    const status = within(dialog).getByRole('status')

    press('Move Archived items up')
    expect(pageOrder().slice(0, 4)).toEqual(['scheduled', 'memory', 'archived', 'usage'])
    expect(button('Move Archived items up')).toHaveFocus()
    expect(status).toHaveTextContent('Archived items, 3 of 9')

    // Across the line, which moves to the next row below it.
    press('Move Agents up')
    expect(pageOrder().slice(4, 6)).toEqual(['agents', 'skills'])
    expect(button('Move Agents up')).toHaveFocus()
    expect(
      dialog.querySelector('[data-qa="sidebar-arrange-pages-divider"]')?.closest('li'),
    ).toHaveAttribute('data-page', 'skills')
    expect(status).toHaveTextContent('Agents, 5 of 9')

    // Its own button disabled by the move: focus takes the opposite one.
    press('Move Memory up')
    expect(pageOrder()[0]).toBe('memory')
    expect(button('Move Memory up')).toBeDisabled()
    expect(button('Move Memory down')).toHaveFocus()
    expect(status).toHaveTextContent('Memory, 1 of 9')

    press('Move Skills down')
    press('Move Skills down')
    press('Move Skills down')
    expect(pageOrder().at(-1)).toBe('skills')
    expect(button('Move Skills up')).toHaveFocus()
    expect(status).toHaveTextContent('Skills, 9 of 9')
  })

  it('puts back the default order with Reset order', () => {
    useSidebarViewStore.setState({ pageOrder: orderWithLast(['scheduled', 'memory']) })
    render(<SidebarPagesSection layout={LAYOUT} />)
    const dialog = openArrange()

    fireEvent.click(button('Reset order'))

    expect(pageOrder()).toEqual(SIDEBAR_PAGE_IDS)
    expect(within(dialog).getByRole('status')).toHaveTextContent('Default order restored')
  })

  it('returns focus to the More row when it closes, by Done or by Escape', () => {
    render(<SidebarPagesSection layout={LAYOUT} />)

    openArrange()
    fireEvent.click(button('Done'))
    expect(screen.queryByRole('dialog', { name: 'Arrange pages' })).toBeNull()
    expect(moreRow()).toHaveFocus()

    const dialog = openArrange()
    fireEvent(dialog, new Event('cancel', { cancelable: true }))
    expect(screen.queryByRole('dialog', { name: 'Arrange pages' })).toBeNull()
    expect(moreRow()).toHaveFocus()
  })
})
