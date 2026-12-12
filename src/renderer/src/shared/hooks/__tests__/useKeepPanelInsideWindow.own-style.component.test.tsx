import { render } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  boxOutsideWindow,
  type FakePanelLayout,
  installFakePanelLayout,
  setWindowSize,
} from '@/test-utils/fake-panel-layout'
import { useKeepPanelInsideWindow } from '../useKeepPanelInsideWindow'

/** A list hung from a caret by its own style, as the `@` suggestions are. */
function CaretList({ caret }: { readonly caret: { readonly top: number; readonly left: number } }) {
  const panelRef = useRef<HTMLDivElement>(null)
  const noAnchor = useRef<Element>(null)
  useKeepPanelInsideWindow({ enabled: true, panelRef, anchorRef: noAnchor, anchorPoint: caret })
  return (
    <div
      data-fake-layout-panel=""
      data-testid="caret-list"
      ref={panelRef}
      style={{ bottom: window.innerHeight - caret.top, left: caret.left }}
    />
  )
}

// Putting back the values from before a fit undid the place React had just written for a new caret,
// and the list stayed where the caret was.
describe('a panel whose component places it', () => {
  let layout: FakePanelLayout
  beforeEach(() => {
    layout = installFakePanelLayout()
  })
  afterEach(() => {
    vi.restoreAllMocks()
    setWindowSize(1024, 768)
  })

  it('goes where its component puts it next, after a fit moved it', () => {
    setWindowSize(420, 400)
    layout.sizePanels(() => true, { width: 280, height: 120 })
    const view = render(<CaretList caret={{ top: 300, left: 380 }} />)
    const list = view.getByTestId('caret-list')
    expect(boxOutsideWindow(list)).toBeNull()
    expect(list.style.left).not.toBe('380px')

    view.rerender(<CaretList caret={{ top: 330, left: 40 }} />)

    expect(boxOutsideWindow(list)).toBeNull()
    expect(list.getBoundingClientRect()).toMatchObject({ left: 40, bottom: 330 })
  })
})
