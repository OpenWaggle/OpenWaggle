import { ParallelWaggleMemberId } from '@shared/types/brand'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  attempt,
  createGroup,
  fusion,
  GPT,
  GROUP_ID,
  OPUS,
} from './parallel-waggle-groups.test-support'
import { apiMocks } from './parallel-waggle-overview.api-mocks'
import { renderOverview, resetOverviewEnvironment } from './parallel-waggle-overview.test-support'

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(
    (await import('./parallel-waggle-overview.api-mocks')).apiMocks,
  ),
}))

beforeEach(resetOverviewEnvironment)

describe('Overview prompt caption, inline rename, thinking level and A/B variants', () => {
  it('expands and collapses a multi-line original prompt caption above the cards', async () => {
    await renderOverview(
      createGroup({
        promptText: 'First line of prompt\nSecond line with extra details',
      }),
    )

    const expand = screen.getByRole('button', { name: 'Expand' })
    expect(expand).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(expand)
    expect(screen.getByRole('button', { name: 'Collapse' })).toHaveAttribute(
      'aria-expanded',
      'true',
    )
    expect(screen.getByTestId('parallel-waggle-prompt-caption')).toHaveTextContent(
      'Second line with extra details',
    )
    fireEvent.click(screen.getByRole('button', { name: 'Collapse' }))
    expect(screen.getByRole('button', { name: 'Expand' })).toHaveAttribute('aria-expanded', 'false')
  })

  it('renames the group inline when clicking the title', async () => {
    apiMocks.renameParallelWaggleGroup.mockResolvedValue({
      status: 'applied',
      group: createGroup({ title: 'Renamed group' }),
      createdMemberIds: [],
    })
    await renderOverview(createGroup())

    fireEvent.click(screen.getByRole('button', { name: /Rename / }))
    const input = screen.getByRole('textbox', { name: 'Group title' })
    fireEvent.change(input, { target: { value: 'Renamed group' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    await waitFor(() =>
      expect(apiMocks.renameParallelWaggleGroup).toHaveBeenCalledWith({
        groupId: GROUP_ID,
        title: 'Renamed group',
      }),
    )
  })

  it('groups Attempts by prompt variant and passes the variant label on per-variant Add model', async () => {
    apiMocks.addParallelWaggleAttempt.mockResolvedValue({
      status: 'applied',
      group: createGroup(),
      createdMemberIds: [],
    })
    await renderOverview(
      createGroup({
        variants: [
          { label: 'A', promptText: 'Prompt A text' },
          { label: 'B', promptText: 'Prompt B text' },
        ],
        members: [
          attempt('a1', OPUS, 0, { variantLabel: 'A' }),
          attempt('a2', GPT, 1, { variantLabel: 'B' }),
        ],
      }),
    )

    expect(screen.getByText('2 prompts')).toBeInTheDocument()
    const sectionA = screen.getByRole('region', { name: 'Prompt variant A' })
    const sectionB = screen.getByRole('region', { name: 'Prompt variant B' })
    expect(sectionA).toHaveTextContent('Prompt A text')
    expect(sectionB).toHaveTextContent('Prompt B text')

    fireEvent.click(within(sectionB).getByRole('button', { name: 'Add model' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Add attempt' }))
    await waitFor(() =>
      expect(apiMocks.addParallelWaggleAttempt).toHaveBeenCalledWith(
        expect.objectContaining({ groupId: GROUP_ID, variantLabel: 'B' }),
      ),
    )
  })

  it('lets the user pick the Fusion thinking level right inside the Fuse bar', async () => {
    const withFusion = createGroup({
      members: [fusion('f1', OPUS), attempt('a1', OPUS, 0), attempt('a2', GPT, 1)],
    })
    apiMocks.startParallelWaggleFusion.mockResolvedValue({
      status: 'applied',
      group: withFusion,
      createdMemberIds: [ParallelWaggleMemberId('f1')],
    })
    await renderOverview(createGroup())
    fireEvent.click(screen.getByRole('button', { name: 'Fuse results' }))

    const bar = screen.getByRole('region', { name: 'Fuse results' })
    fireEvent.change(within(bar).getByRole('combobox', { name: 'Fusion thinking level' }), {
      target: { value: 'high' },
    })
    fireEvent.click(within(bar).getByRole('button', { name: 'Start fusion' }))

    await waitFor(() =>
      expect(apiMocks.startParallelWaggleFusion).toHaveBeenCalledWith(
        expect.objectContaining({
          groupId: GROUP_ID,
          thinkingLevel: 'high',
        }),
      ),
    )
  })
})
