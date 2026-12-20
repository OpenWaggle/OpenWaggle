import { render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HeaderLeft } from '../HeaderControls'

function renderHeaderLeft() {
  return render(
    <HeaderLeft
      activeBranchName={null}
      projectPath={null}
      sessionId={null}
      sidebarOpen={false}
      title="Working session"
      onToggleSidebar={vi.fn()}
    />,
  )
}

const showSidebar = () => document.querySelector('[data-qa="header-show-sidebar"]')

describe('Show sidebar in the chat header', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('starts clear of the macOS window buttons', () => {
    vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue('Macintosh; Intel Mac OS X')
    renderHeaderLeft()
    expect(showSidebar()).toHaveClass('ml-15')
  })

  it('starts at the edge where the window draws its own title bar', () => {
    vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue('Windows NT 10.0; Win64; x64')
    renderHeaderLeft()
    expect(showSidebar()).not.toHaveClass('ml-15')
  })
})
