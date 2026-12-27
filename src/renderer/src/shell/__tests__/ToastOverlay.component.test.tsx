import { act, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { ToastOverlay } from '../ToastOverlay'
import { useUIStore } from '../ui-store'

afterEach(() => {
  act(() => useUIStore.getState().clearToast())
})

describe('ToastOverlay', () => {
  // Failed against ToastOverlay.tsx, whose toast had no role, so a screen reader heard none.
  it('shows each toast inside a status region that is there before the toast', () => {
    render(<ToastOverlay />)
    const region = screen.getByRole('status')
    expect(region).toBeEmptyDOMElement()

    act(() =>
      useUIStore
        .getState()
        .showNoticeToast('TanStack Source holds this comment for a maintainer to review.'),
    )

    expect(screen.getByRole('status')).toBe(region)
    expect(region).toHaveTextContent(
      'TanStack Source holds this comment for a maintainer to review.',
    )
  })
})
