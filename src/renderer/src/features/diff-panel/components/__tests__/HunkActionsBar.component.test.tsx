import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { LocalHunkActionHandlers } from '../../lib/hunk-actions'
import { HunkActionsBar } from '../HunkActionsBar'

function handlers(overrides: Partial<LocalHunkActionHandlers> = {}) {
  return {
    canStageFile: () => true,
    canUnstageFile: () => true,
    canRevertFile: () => true,
    onStageHunk: vi.fn(),
    onUnstageHunk: vi.fn(),
    onRevertHunk: vi.fn(),
    ...overrides,
  } satisfies LocalHunkActionHandlers
}

describe('HunkActionsBar', () => {
  it('sends the file and section of its own bar to each action', async () => {
    const actions = handlers()
    render(<HunkActionsBar filePath="src/a.ts" hunkIndex={2} hunkActions={actions} />)

    await userEvent.click(screen.getByRole('button', { name: 'Stage' }))
    await userEvent.click(screen.getByRole('button', { name: 'Unstage' }))
    await userEvent.click(screen.getByRole('button', { name: 'Revert' }))

    expect(actions.onStageHunk).toHaveBeenCalledExactlyOnceWith('src/a.ts', 2)
    expect(actions.onUnstageHunk).toHaveBeenCalledExactlyOnceWith('src/a.ts', 2)
    expect(actions.onRevertHunk).toHaveBeenCalledExactlyOnceWith('src/a.ts', 2)
  })

  it('offers only what the file allows and disables the bar with its reason', () => {
    render(
      <HunkActionsBar
        filePath="src/a.ts"
        hunkIndex={0}
        hunkActions={handlers({
          canUnstageFile: () => false,
          disabledReason: 'Worker is running',
        })}
      />,
    )

    expect(screen.queryByRole('button', { name: 'Unstage' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Stage' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Revert' })).toHaveAttribute(
      'title',
      'Worker is running',
    )
  })
})
