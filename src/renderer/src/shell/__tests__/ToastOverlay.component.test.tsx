import { act, fireEvent, render, screen } from '@testing-library/react'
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
    // No box, so no gap in the column of floating notices.
    expect(region).toHaveClass('contents')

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

  // Failed against ToastOverlay.tsx, which drew Dismiss only on a persistent toast, so a notice sat
  // 8 s over the inspector's header buttons with no way to put it away.
  it('lets a person dismiss a notice before its 8 s are up', () => {
    render(<ToastOverlay />)
    act(() => useUIStore.getState().showNoticeToast('GitLab started the rebase.'))

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))

    expect(screen.getByRole('status')).toBeEmptyDOMElement()
    expect(useUIStore.getState().toastData).toBeNull()
  })

  it('keeps a plain toast without a close button', () => {
    render(<ToastOverlay />)
    act(() => useUIStore.getState().showToast('Copied.'))

    expect(screen.getByRole('status')).toHaveTextContent('Copied.')
    expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull()
  })
})
