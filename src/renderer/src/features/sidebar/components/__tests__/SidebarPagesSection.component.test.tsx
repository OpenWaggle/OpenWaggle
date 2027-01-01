import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { SIDEBAR_PAGE_IDS } from '@/shared/lib/sidebar-pages'
import { installModalDialogStub } from '@/test-utils/modal-dialog'
import { useSidebarViewStore } from '../../state/sidebar-view-store'
import { SidebarPagesSection } from '../SidebarPagesSection'
import {
  LAYOUT,
  moreRow,
  openMore,
  orderWithLast,
  pageOrder,
  row,
} from './sidebar-pages.test-utils'

const { figures, navigateMock, prefetchUsageMock } = vi.hoisted(() => {
  const initial: { todaySpend: string | null; needsAttention: boolean; review: string | null } = {
    todaySpend: null,
    needsAttention: false,
    review: null,
  }
  return { figures: initial, navigateMock: vi.fn(), prefetchUsageMock: vi.fn() }
})

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => navigateMock,
  useRouterState: (options: {
    readonly select: (state: { readonly location: { readonly pathname: string } }) => string
  }) => options.select({ location: { pathname: '/' } }),
}))

vi.mock('@/features/usage-cost', () => ({
  useTodaySpend: () => figures.todaySpend,
  usePrefetchUsageCostPage: () => prefetchUsageMock,
}))
vi.mock('@/features/scheduled-tasks', () => ({
  useScheduledTasksNeedAttention: () => figures.needsAttention,
}))
// Its figure reads the Host in a chunk of its own; PullRequestsFigure's tests cover it. Here it
// draws what PullRequestsFigure draws for `figures.review`.
vi.mock('@/features/pull-requests', () => ({
  PullRequestsSidebarFigure: ({ glyph, id }: { readonly glyph: boolean; readonly id?: string }) =>
    figures.review === null ? null : (
      <span id={id} data-qa="sidebar-page-review-figure" data-glyph={String(glyph)}>
        <span className="sr-only">, </span>
        {figures.review}
        <span className="sr-only"> waiting on your review</span>
      </span>
    ),
  pullRequestsPagePrefetchHandlers: {},
}))

beforeAll(installModalDialogStub)

beforeEach(() => {
  figures.todaySpend = null
  figures.needsAttention = false
  figures.review = null
  navigateMock.mockReset()
  prefetchUsageMock.mockReset()
  useSidebarViewStore.setState({ pageOrder: SIDEBAR_PAGE_IDS, pagesFolded: false })
})

describe('page row figures (ADR 0093, decision 7)', () => {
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
    expect(moreRow()).toHaveAccessibleName('More pages, 5')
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
    expect(more).toHaveAccessibleName('More pages, 5, Scheduled tasks needs attention')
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

  it('shows the review figure on the More row and in its menu while Pull requests is behind More', () => {
    figures.review = '4'
    useSidebarViewStore.setState({ pageOrder: orderWithLast(['pull-requests-issues']) })
    render(<SidebarPagesSection layout={LAYOUT} />)

    const more = moreRow()
    expect(more).toHaveAccessibleName('More pages, 5')
    expect(more).toHaveAccessibleDescription(/4\s*waiting on your review/)
    expect(more).toHaveTextContent('4')
    // Beside the More row's count of pages, the figure carries the Pull requests glyph.
    const reviewFigure = '[data-qa="sidebar-page-review-figure"]'
    expect(more?.querySelector(reviewFigure)).toHaveAttribute('data-glyph', 'true')

    const menu = openMore()
    const item = within(menu)
      .getAllByRole('menuitem')
      .find((entry) => entry.getAttribute('data-page') === 'pull-requests-issues')
    expect(item).toHaveTextContent('4 waiting on your review')
    expect(item?.querySelector(reviewFigure)).toHaveAttribute('data-glyph', 'false')
  })

  it('starts loading Usage & Cost when its row or More item is pointed at or focused, and no other page', () => {
    render(<SidebarPagesSection layout={LAYOUT} />)
    fireEvent.pointerEnter(row('scheduled'))
    expect(prefetchUsageMock).not.toHaveBeenCalled()
    fireEvent.pointerEnter(row('usage'))
    fireEvent.focus(row('usage'))
    expect(prefetchUsageMock).toHaveBeenCalledTimes(2)
  })

  it('starts loading Usage & Cost from its item behind More', () => {
    useSidebarViewStore.setState({ pageOrder: orderWithLast(['usage']) })
    render(<SidebarPagesSection layout={LAYOUT} />)
    const menu = openMore()
    fireEvent.pointerEnter(within(menu).getByRole('menuitem', { name: 'Usage & Cost' }))
    expect(prefetchUsageMock).toHaveBeenCalledTimes(1)
  })
})

describe('moving page rows from the keyboard (ADR 0093, decision 4)', () => {
  it('moves the focused row with Alt+ArrowUp and Alt+ArrowDown, keeping focus and announcing', () => {
    render(<SidebarPagesSection layout={LAYOUT} />)

    act(() => row('scheduled').focus())
    fireEvent.keyDown(row('scheduled'), { key: 'ArrowUp', altKey: true })

    expect(pageOrder().slice(0, 2)).toEqual(['scheduled', 'pull-requests-issues'])
    expect(row('scheduled')).toHaveFocus()
    expect(screen.getByRole('status')).toHaveTextContent('Scheduled tasks, 1 of 10')

    // The top stops it.
    fireEvent.keyDown(row('scheduled'), { key: 'ArrowUp', altKey: true })
    expect(pageOrder()).toEqual(['scheduled', 'pull-requests-issues', ...SIDEBAR_PAGE_IDS.slice(2)])

    fireEvent.keyDown(row('scheduled'), { key: 'ArrowDown', altKey: true })
    expect(pageOrder()).toEqual(SIDEBAR_PAGE_IDS)
    expect(row('scheduled')).toHaveFocus()
  })

  it('moves the last shown row behind More with Alt+ArrowDown, focusing More', () => {
    render(<SidebarPagesSection layout={LAYOUT} />)

    act(() => row('archived').focus())
    fireEvent.keyDown(row('archived'), { key: 'ArrowDown', altKey: true })

    expect(pageOrder().slice(2, 6)).toEqual(['memory', 'usage', 'skills', 'archived'])
    expect(row('usage')).toBeTruthy()
    expect(moreRow()).toHaveFocus()
    expect(screen.getByRole('status')).toHaveTextContent('Archived items, 6 of 10, in More')

    // Moving a page out of More from the keyboard is the dialog's.
    const menu = openMore()
    const archived = within(menu)
      .getAllByRole('menuitem')
      .find((item) => item.getAttribute('data-page') === 'archived')
    fireEvent.keyDown(archived ?? document.body, { key: 'ArrowUp', altKey: true })
    expect(pageOrder()[5]).toBe('archived')
  })

  it('leaves the last row alone when no page is behind More', () => {
    render(<SidebarPagesSection layout={{ ...LAYOUT, pagesShown: 10, pagesMore: false }} />)

    fireEvent.keyDown(row('waggle'), { key: 'ArrowDown', altKey: true })

    expect(pageOrder()).toEqual(SIDEBAR_PAGE_IDS)
  })
})

describe('Arrange pages (ADR 0093, decision 4)', () => {
  /** The dialog loads on first use, so it is awaited. */
  async function openArrange() {
    const menu = openMore()
    const items = within(menu).getAllByRole('menuitem')
    const arrange = items.at(-1)
    expect(arrange).toHaveTextContent('Arrange pages…')
    fireEvent.click(arrange ?? document.body)
    return screen.findByRole('dialog', { name: 'Arrange pages' })
  }
  const button = (name: string) => screen.getByRole('button', { name })
  /** A click as Chromium gives it: the button takes focus, then the click lands. */
  const press = (name: string) => {
    act(() => button(name).focus())
    fireEvent.click(button(name))
  }

  it('lists every page in order with the line after the fifth, and disables the ends', async () => {
    render(<SidebarPagesSection layout={LAYOUT} />)
    const dialog = await openArrange()

    const rows = [...dialog.querySelectorAll('[data-qa="sidebar-arrange-page"]')]
    expect(rows.map((item) => item.getAttribute('data-page'))).toEqual(SIDEBAR_PAGE_IDS)
    const divider = dialog.querySelector('[data-qa="sidebar-arrange-pages-divider"]')
    expect(divider).toHaveTextContent('Pages above show in the sidebar. Pages below are in More.')
    // It leads the sixth row, so the list stays ten items.
    expect(rows[5]?.firstElementChild).toBe(divider)
    expect(button('Move Pull requests & Issues up')).toBeDisabled()
    expect(button('Move Pull requests & Issues down')).toBeEnabled()
    expect(button('Move Waggle Mode up')).toBeEnabled()
    expect(button('Move Waggle Mode down')).toBeDisabled()
  })

  it('applies each move at once, keeps focus on the pressed button and announces it', async () => {
    render(<SidebarPagesSection layout={LAYOUT} />)
    const dialog = await openArrange()
    const status = within(dialog).getByRole('status')

    press('Move Usage & Cost up')
    expect(pageOrder().slice(0, 5)).toEqual([
      'pull-requests-issues',
      'scheduled',
      'usage',
      'memory',
      'archived',
    ])
    expect(button('Move Usage & Cost up')).toHaveFocus()
    expect(status).toHaveTextContent('Usage & Cost, 3 of 10')

    // Across the line, which moves to the next row below it.
    press('Move Skills up')
    expect(pageOrder().slice(4, 6)).toEqual(['skills', 'archived'])
    expect(button('Move Skills up')).toHaveFocus()
    expect(
      dialog.querySelector('[data-qa="sidebar-arrange-pages-divider"]')?.closest('li'),
    ).toHaveAttribute('data-page', 'archived')
    expect(status).toHaveTextContent('Skills, 5 of 10')

    // Its own button disabled by the move: focus takes the opposite one.
    press('Move Scheduled tasks up')
    expect(pageOrder()[0]).toBe('scheduled')
    expect(button('Move Scheduled tasks up')).toBeDisabled()
    expect(button('Move Scheduled tasks down')).toHaveFocus()
    expect(status).toHaveTextContent('Scheduled tasks, 1 of 10')

    press('Move Agents down')
    press('Move Agents down')
    press('Move Agents down')
    expect(pageOrder().at(-1)).toBe('agents')
    expect(button('Move Agents up')).toHaveFocus()
    expect(status).toHaveTextContent('Agents, 10 of 10')
  })

  it('puts back the default order with Reset order', async () => {
    useSidebarViewStore.setState({ pageOrder: orderWithLast(['scheduled', 'memory']) })
    render(<SidebarPagesSection layout={LAYOUT} />)
    const dialog = await openArrange()

    fireEvent.click(button('Reset order'))

    expect(pageOrder()).toEqual(SIDEBAR_PAGE_IDS)
    expect(within(dialog).getByRole('status')).toHaveTextContent('Default order restored')
  })

  it('returns focus to the More row when it closes, by Done or by Escape', async () => {
    render(<SidebarPagesSection layout={LAYOUT} />)

    await openArrange()
    fireEvent.click(button('Done'))
    expect(screen.queryByRole('dialog', { name: 'Arrange pages' })).toBeNull()
    expect(moreRow()).toHaveFocus()

    const dialog = await openArrange()
    fireEvent(dialog, new Event('cancel', { cancelable: true }))
    expect(screen.queryByRole('dialog', { name: 'Arrange pages' })).toBeNull()
    expect(moreRow()).toHaveFocus()
  })
})
