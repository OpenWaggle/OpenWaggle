import { fromAny } from '@total-typescript/shoehorn'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { OverviewBar } from '../components/OverviewBar'

describe('OverviewBar Keep confirmation', () => {
  it('opens on Cancel, so Enter does not archive the other members', () => {
    const onCancel = vi.fn()
    const onConfirm = vi.fn()
    render(
      <OverviewBar
        hasFusion={false}
        canFuse
        fuse={fromAny({ active: false, start: vi.fn() })}
        totalAttempts={2}
        keep={{
          name: 'GPT-5',
          removeOtherWorktrees: false,
          onRemoveOtherWorktreesChange: vi.fn(),
          onCancel,
          onConfirm,
        }}
        busy={false}
        onStartFusion={vi.fn()}
      />,
    )

    const bar = screen.getByRole('region', { name: 'Keep confirmation' })
    const cancel = within(bar).getByRole('button', { name: 'Cancel' })
    expect(cancel).toHaveFocus()
    fireEvent.click(cancel)
    expect(onCancel).toHaveBeenCalledOnce()
    expect(onConfirm).not.toHaveBeenCalled()
  })
})
