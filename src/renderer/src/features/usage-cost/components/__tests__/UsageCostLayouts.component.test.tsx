import type { UsageCostLayoutQuery, UsageCostLayoutResult } from '@shared/types/usage-cost'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { UsageCostPageView } from '../UsageCostPage'
import { layoutAnswer, resetUsageCostStores } from './usage-cost-layouts.test-utils'

const mocks = vi.hoisted(() => ({
  getUsageCostLayout: vi.fn<(query: UsageCostLayoutQuery) => Promise<UsageCostLayoutResult>>(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(mocks),
}))

const totalOf = (label: string) =>
  within(screen.getByRole('region', { name: 'Totals' })).getByText(label).nextElementSibling
const layoutsAsked = () => mocks.getUsageCostLayout.mock.calls.map(([query]) => query.layout)
const chart = () => screen.getByRole('group', { name: 'Daily spend by project' })
const bar = (name: string) => within(chart()).getByRole('button', { name })

async function openPage() {
  renderWithQueryClient(<UsageCostPageView />)
  await screen.findByRole('checkbox', { name: 'Alpha' })
}

beforeEach(() => {
  resetUsageCostStores()
  mocks.getUsageCostLayout.mockReset()
  mocks.getUsageCostLayout.mockImplementation(layoutAnswer)
})

describe('Usage layouts', () => {
  it('reads each layout the first time its tab opens, and only then', async () => {
    await openPage()
    expect(layoutsAsked()).toEqual(['projects'])

    fireEvent.click(screen.getByRole('tab', { name: 'Models' }))
    expect(await screen.findByRole('rowheader', { name: /Claude Opus 5\.5/ })).toBeInTheDocument()
    expect(layoutsAsked()).toEqual(['projects', 'models'])

    fireEvent.click(screen.getByRole('tab', { name: 'Hives & sessions' }))
    expect(await screen.findByText('Ship the layouts')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('tab', { name: 'Models' }))
    expect(screen.getByRole('rowheader', { name: /Claude Opus 5\.5/ })).toBeInTheDocument()
    expect(layoutsAsked()).toEqual(['projects', 'models', 'hives'])
  })

  it('moves between tabs with the arrow keys', async () => {
    await openPage()
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Projects' }), { key: 'ArrowLeft' })
    expect(screen.getByRole('tab', { name: 'Hives & sessions' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    expect(screen.getByRole('tab', { name: 'Hives & sessions' })).toHaveFocus()
  })

  it('narrows the chart, the totals and the other layouts to the ticked projects', async () => {
    await openPage()
    expect(bar('Dec 21, $2.00')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('checkbox', { name: 'Beta' }))

    expect(screen.getByRole('heading', { name: 'Daily spend · Beta' })).toBeInTheDocument()
    expect(bar('Dec 22, $0.00')).toBeInTheDocument()
    expect(totalOf('Estimated spend')).toHaveTextContent('$2.00')
    expect(totalOf('Sessions')).toHaveTextContent('1')
    expect(totalOf('Worktrees')).toHaveTextContent('0')

    fireEvent.click(screen.getByRole('tab', { name: 'Models' }))
    const models = await screen.findByRole('region', { name: 'Models' })
    expect(
      within(models)
        .getAllByRole('rowheader')
        .map((cell) => cell.textContent),
    ).toEqual(['Claude Opus 5.5anthropic · amazon-bedrock'])
    expect(within(models).getByRole('row', { name: /Claude Opus 5\.5/ })).toHaveTextContent('$2.00')

    fireEvent.click(screen.getByRole('tab', { name: 'Hives & sessions' }))
    expect(await screen.findByText('Beta migration')).toBeInTheDocument()
    expect(screen.queryByText('Ship the layouts')).toBeNull()
    expect(screen.queryByText('Fix the flaky checkout test')).toBeNull()
    expect(screen.getByText('Untitled session')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('tab', { name: 'Projects' }))
    fireEvent.click(screen.getByRole('button', { name: 'Show all projects' }))
    expect(totalOf('Estimated spend')).toHaveTextContent('$6.00')
    expect(screen.getByRole('heading', { name: 'Daily spend · All projects' })).toBeInTheDocument()
  })

  it('pins a day, re-ranking the list and turning the totals into that day’s, and unpins it', async () => {
    await openPage()

    fireEvent.click(bar('Dec 22, $3.00'))

    expect(bar('Dec 22, $3.00')).toHaveAttribute('aria-pressed', 'true')
    expect(totalOf('Estimated spend on Dec 22')).toHaveTextContent('$3.00')
    expect(totalOf('Tokens on Dec 22')).toHaveTextContent('750')
    expect(screen.queryByText('Sessions')).toBeNull()
    const list = screen.getByRole('region', { name: 'Projects' })
    expect(within(list).getByRole('heading', { name: 'Projects on Dec 22' })).toBeInTheDocument()
    expect(
      within(list)
        .getAllByRole('checkbox')
        .map((box) => box.getAttribute('aria-label')),
    ).toEqual(['Alpha'])

    fireEvent.click(bar('Dec 22, $3.00'))
    expect(totalOf('Estimated spend')).toHaveTextContent('$6.00')

    fireEvent.click(bar('Dec 22, $3.00'))
    fireEvent.click(screen.getByRole('button', { name: 'Unpin Dec 22' }))
    expect(bar('Dec 22, $3.00')).toHaveAttribute('aria-pressed', 'false')
    expect(within(list).getAllByRole('checkbox')).toHaveLength(2)
  })

  it('shows a day’s breakdown by project while a bar is pointed at', async () => {
    await openPage()
    fireEvent.pointerEnter(bar('Dec 22, $3.00'))
    expect(screen.getByRole('tooltip')).toHaveTextContent('Dec 22$3.00Alpha$3.00')
    fireEvent.pointerLeave(bar('Dec 22, $3.00'))
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('measures in tokens with the Cost/Tokens switch, and makes the chart taller', async () => {
    await openPage()
    fireEvent.click(screen.getByRole('radio', { name: 'Tokens' }))
    const tokens = screen.getByRole('group', { name: 'Daily tokens by project' })
    expect(within(tokens).getByRole('button', { name: 'Dec 22, 750' })).toBeInTheDocument()
    expect(tokens).toHaveClass('h-60')

    fireEvent.click(screen.getByRole('button', { name: 'Bigger chart' }))
    expect(tokens).toHaveClass('h-105')
  })

  it('lists each model with its cache hit rate and cost per million tokens', async () => {
    await openPage()
    fireEvent.click(screen.getByRole('tab', { name: 'Models' }))
    const models = await screen.findByRole('region', { name: 'Models' })
    const opus = within(models).getByRole('row', { name: /Claude Opus 5\.5/ })
    // 600 cache reads of 1,300 input-side tokens; $5.00 over 1,300 tokens.
    expect(
      within(opus)
        .getAllByRole('cell')
        .map((cell) => cell.textContent),
    ).toEqual(['1.3k', '46%', '$3,846', '$5.00'])
    const grid = screen.getByRole('region', { name: 'By project and model' })
    await waitFor(() =>
      expect(
        within(grid)
          .getAllByRole('rowheader')
          .map((cell) => cell.textContent),
      ).toEqual(['Alpha', 'Beta']),
    )
  })
})
