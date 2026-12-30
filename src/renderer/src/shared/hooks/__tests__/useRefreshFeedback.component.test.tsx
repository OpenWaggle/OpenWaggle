import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Button } from '@/shared/ui/Button'
import {
  MIN_REFRESH_SPIN_MS,
  REFRESH_ICON_SPIN_CLASS,
  useRefreshFeedback,
} from '../useRefreshFeedback'

function RefreshHarness({ isRefreshing = false }: { readonly isRefreshing?: boolean }) {
  const { spinning, trigger } = useRefreshFeedback(isRefreshing)
  return (
    <Button
      variant="secondary"
      size="xs"
      data-spinning={String(spinning)}
      aria-busy={isRefreshing}
      onClick={trigger}
    >
      <span data-testid="icon" className={spinning ? REFRESH_ICON_SPIN_CLASS : undefined} />
      Refresh
    </Button>
  )
}

describe('useRefreshFeedback', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('stays idle initially and spins for at least MIN_REFRESH_SPIN_MS after a click', () => {
    render(<RefreshHarness />)
    const button = screen.getByRole('button', { name: 'Refresh' })
    const icon = screen.getByTestId('icon')

    expect(button).toHaveAttribute('data-spinning', 'false')
    expect(icon).not.toHaveClass('animate-spin')

    fireEvent.click(button)
    expect(button).toHaveAttribute('data-spinning', 'true')
    expect(icon).toHaveClass('animate-spin', 'motion-reduce:animate-none')

    act(() => {
      vi.advanceTimersByTime(MIN_REFRESH_SPIN_MS - 1)
    })
    expect(button).toHaveAttribute('data-spinning', 'true')

    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(button).toHaveAttribute('data-spinning', 'false')
    expect(icon).not.toHaveClass('animate-spin')
  })

  it('keeps spinning seamlessly when external isRefreshing outlasts MIN_REFRESH_SPIN_MS', () => {
    const { rerender } = render(<RefreshHarness isRefreshing={false} />)
    const button = screen.getByRole('button', { name: 'Refresh' })

    fireEvent.click(button)
    rerender(<RefreshHarness isRefreshing />)

    act(() => {
      vi.advanceTimersByTime(MIN_REFRESH_SPIN_MS + 500)
    })
    expect(button).toHaveAttribute('data-spinning', 'true')

    rerender(<RefreshHarness isRefreshing={false} />)
    expect(button).toHaveAttribute('data-spinning', 'false')
  })

  it('resets the minimum duration on a subsequent click and cleans up on unmount', () => {
    const { unmount } = render(<RefreshHarness />)
    const button = screen.getByRole('button', { name: 'Refresh' })

    fireEvent.click(button)
    act(() => {
      vi.advanceTimersByTime(MIN_REFRESH_SPIN_MS / 2)
    })
    fireEvent.click(button)
    act(() => {
      vi.advanceTimersByTime(MIN_REFRESH_SPIN_MS / 2)
    })
    expect(button).toHaveAttribute('data-spinning', 'true')

    unmount()
    act(() => {
      vi.advanceTimersByTime(MIN_REFRESH_SPIN_MS)
    })
  })
})
