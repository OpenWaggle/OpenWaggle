import { render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SIDEBAR_ROW_PX } from '../../constants/sidebar-layout'
import { useSidebarViewStore } from '../../state/sidebar-view-store'
import { useSidebarSectionLayout } from '../useSidebarSectionLayout'

const ROW_PX = {
  pinned: SIDEBAR_ROW_PX.sessionOneLine,
  chats: SIDEBAR_ROW_PX.chatOneLine,
  projects: SIDEBAR_ROW_PX.sessionOneLine,
}
/**
 * Just enough for the five page rows and More, the toolbar, the Chats heading, and the Projects
 * heading with its four rows: 26 + 6 × 28, 44, 26, and 26 + 4 × 30. Six more pixels would be
 * needed for a handle.
 */
const FITS_WITHOUT_A_HANDLE_PX = 410

function Sections({ chats }: { readonly chats: number }) {
  const { ref, layout } = useSidebarSectionLayout({ pinned: 0, chats }, ROW_PX)
  return (
    <div ref={ref} role="status">
      {layout.pagesShown} pages shown
    </div>
  )
}

function measureEveryElementAs(height: number) {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 316, height),
  )
}

const initialView = useSidebarViewStore.getInitialState()

describe('useSidebarSectionLayout', () => {
  beforeEach(() => useSidebarViewStore.setState(initialView, true))
  afterEach(() => vi.restoreAllMocks())

  it('measures the sections on mount, so the first paint is already squeezed', () => {
    measureEveryElementAs(FITS_WITHOUT_A_HANDLE_PX)

    render(<Sections chats={4} />)

    // Four Chats rows and their handle do not fit beside five pages at this height.
    expect(screen.getByRole('status')).not.toHaveTextContent('5 pages shown')
  })

  it('counts no resize handle for a Chats that is only its heading', () => {
    measureEveryElementAs(FITS_WITHOUT_A_HANDLE_PX)

    render(<Sections chats={0} />)

    expect(screen.getByRole('status')).toHaveTextContent('5 pages shown')
  })

  it('squeezes nothing before the height is measured', () => {
    measureEveryElementAs(0)

    render(<Sections chats={4} />)

    expect(screen.getByRole('status')).toHaveTextContent('5 pages shown')
  })
})
