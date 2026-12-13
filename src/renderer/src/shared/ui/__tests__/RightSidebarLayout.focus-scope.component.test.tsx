import { act, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RightSidebarLayout } from '../RightSidebarLayout'
import { useSidebarWidthStore } from '../right-sidebar-width-store'
import { installMatchMedia, layoutProps } from './right-sidebar-layout.test-harness'

describe('RightSidebarLayout focus on a Session switch', () => {
  beforeEach(() => {
    window.localStorage.clear()
    useSidebarWidthStore.setState({ widths: {} })
    installMatchMedia(false)
    vi.restoreAllMocks()
  })

  it('leaves focus in the main content when the sidebar opens because the Session changed', async () => {
    const main = <textarea aria-label="Message" defaultValue="" />
    const view = render(
      <RightSidebarLayout {...layoutProps(false)} focusScopeKey="session-a">
        {main}
      </RightSidebarLayout>,
    )
    const message = screen.getByRole('textbox', { name: 'Message' })
    message.focus()

    view.rerender(
      <RightSidebarLayout {...layoutProps(true)} focusScopeKey="session-b">
        {main}
      </RightSidebarLayout>,
    )
    await act(() => Promise.resolve())

    expect(screen.getByRole('button', { name: 'Diff content' })).toBeVisible()
    expect(message).toHaveFocus()
  })

  it('moves focus into a sidebar the user opens within the same Session', async () => {
    const view = render(
      <RightSidebarLayout {...layoutProps(false)} focusScopeKey="session-a">
        <div>Main content</div>
      </RightSidebarLayout>,
    )
    view.rerender(
      <RightSidebarLayout {...layoutProps(true)} focusScopeKey="session-a">
        <div>Main content</div>
      </RightSidebarLayout>,
    )

    await waitFor(() => expect(screen.getByRole('button', { name: 'Diff content' })).toHaveFocus())
  })
})
