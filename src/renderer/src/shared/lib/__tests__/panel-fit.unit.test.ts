import { describe, expect, it } from 'vitest'
import { type FitBox, fitPanelInside, intersectBoxes, PANEL_EDGE_INSET_PX } from '../panel-fit'

/** A 420 × 400 Session pop-out, its smallest size. */
const WINDOW: FitBox = { top: 0, left: 0, right: 420, bottom: 400 }

function box(left: number, top: number, width: number, height: number) {
  const fitBox: FitBox = { left, top, right: left + width, bottom: top + height }
  return fitBox
}

function inside(panel: FitBox, bounds: FitBox) {
  return (
    panel.left >= bounds.left &&
    panel.right <= bounds.right &&
    panel.top >= bounds.top &&
    panel.bottom <= bounds.bottom
  )
}

describe('fitPanelInside', () => {
  it('leaves a panel that fits where its classes put it', () => {
    const anchor = box(100, 340, 26, 26)
    expect(fitPanelInside({ panel: box(100, 140, 160, 196), anchor, bounds: WINDOW })).toBeNull()
  })

  it('lines a menu up with its trigger’s right edge when it would open past the window', () => {
    // The thinking level's "…" near the right edge of a 420px pop-out, its menu opening right.
    const anchor = box(330, 352, 26, 26)
    const placement = fitPanelInside({ panel: box(330, 152, 160, 196), anchor, bounds: WINDOW })
    expect(placement).toEqual({ left: 356 - 160, top: 152, maxWidth: null, maxHeight: null })
  })

  it('pushes a panel inside the window when neither edge of its trigger leaves room', () => {
    const anchor = box(200, 352, 26, 26)
    const placement = fitPanelInside({ panel: box(200, 100, 300, 248), anchor, bounds: WINDOW })
    expect(placement?.left).toBe(420 - PANEL_EDGE_INSET_PX - 300)
  })

  it('pushes a caret’s list inside the window as little as it takes, never across the caret', () => {
    // A `#` typed at the end of a Composer line, 598px across a 760px window.
    const caret = box(598, 695, 0, 0)
    const placement = fitPanelInside({
      panel: box(598, 555, 400, 138),
      anchor: caret,
      bounds: { top: 0, left: 0, right: 760, bottom: 800 },
    })
    expect(placement?.left).toBe(760 - PANEL_EDGE_INSET_PX - 400)
  })

  it('narrows a panel wider than the window', () => {
    const anchor = box(20, 352, 26, 26)
    const placement = fitPanelInside({ panel: box(20, 200, 500, 148), anchor, bounds: WINDOW })
    expect(placement).toMatchObject({ left: PANEL_EDGE_INSET_PX, maxWidth: 420 - 16 })
  })

  it('opens below its trigger when there is no room above and room below', () => {
    const anchor = box(20, 60, 26, 26)
    const placement = fitPanelInside({ panel: box(20, -144, 160, 200), anchor, bounds: WINDOW })
    expect(placement).toMatchObject({ top: 86 + 4, maxHeight: null })
  })

  it('scrolls a tall panel inside itself on the roomier side', () => {
    // A menu taller than either side of its trigger in a 400px-high window.
    const anchor = box(20, 300, 26, 26)
    const placement = fitPanelInside({ panel: box(20, -204, 220, 500), anchor, bounds: WINDOW })
    expect(placement).toMatchObject({ maxHeight: 300 - 4 - PANEL_EDGE_INSET_PX })
    expect(placement?.top).toBe(PANEL_EDGE_INSET_PX)
  })

  it('keeps the moved panel inside the window in every case above', () => {
    const cases = [
      { panel: box(330, 152, 160, 196), anchor: box(330, 352, 26, 26) },
      { panel: box(200, 100, 300, 248), anchor: box(200, 352, 26, 26) },
      { panel: box(20, -144, 160, 200), anchor: box(20, 60, 26, 26) },
      { panel: box(20, -204, 220, 500), anchor: box(20, 300, 26, 26) },
    ]
    for (const input of cases) {
      const placement = fitPanelInside({ ...input, bounds: WINDOW })
      if (placement === null) throw new Error('expected a move')
      const shownWidth = placement.maxWidth ?? input.panel.right - input.panel.left
      const shownHeight = placement.maxHeight ?? input.panel.bottom - input.panel.top
      expect(inside(box(placement.left, placement.top, shownWidth, shownHeight), WINDOW)).toBe(true)
    }
  })

  // The thinking menu at 110% with touch, moved down (the header clipped it) but kept 2px from the
  // window's right edge, which it fitted only without the inset.
  it('keeps a panel it moves clear of every edge by the inset, the edge it already fitted too', () => {
    const column: FitBox = { top: 53, left: 0, right: 420, bottom: 400 }
    const anchor = box(242, 358, 28, 29)
    const placement = fitPanelInside({ panel: box(242, 31, 176, 323), anchor, bounds: column })
    expect(placement?.left).toBe(270 - 176)
    expect(placement?.top).toBe(53 + PANEL_EDGE_INSET_PX)
    // And down: moved across, a menu 2px from the window's top keeps the inset there too.
    const tall = fitPanelInside({
      panel: box(330, 2, 160, 196),
      anchor: box(330, 202, 26, 26),
      bounds: WINDOW,
    })
    expect(tall).toMatchObject({
      top: PANEL_EDGE_INSET_PX,
      maxHeight: 202 - 4 - PANEL_EDGE_INSET_PX,
    })
  })

  // And one that fits the window untouched, but not by the inset: the thinking menu at 110% in a
  // 420 × 600 pop-out with touch, 2px from the right edge.
  it('moves a panel inside the window but closer to its edge than the inset', () => {
    const anchor = box(242, 536, 28, 29)
    const bounds: FitBox = { top: 0, left: 0, right: 420, bottom: 600 }
    const placement = fitPanelInside({ panel: box(242, 209, 176, 323), anchor, bounds })
    expect(placement).toEqual({ left: 270 - 176, top: 209, maxWidth: null, maxHeight: null })
  })

  it('treats a clipping ancestor as the edge', () => {
    const column: FitBox = { top: 48, left: 0, right: 420, bottom: 400 }
    const anchor = box(20, 60, 26, 26)
    // Fits in the window above its trigger, but the header above the column clips it.
    const placement = fitPanelInside({ panel: box(20, 20, 160, 36), anchor, bounds: column })
    expect(placement?.top).toBe(86 + 4)
  })

  // The Files editor's language menu, in a 36px toolbar that clips it, was squeezed to no height
  // and drawn as an empty strip over the toolbar's Edit button.
  it('leaves a panel where it was when the clips around it leave less than a row to show it in', () => {
    const toolbar: FitBox = { top: 84, left: 612, right: 1006, bottom: 120 }
    const anchor = box(700, 90, 24, 24)
    expect(fitPanelInside({ panel: box(700, -270, 288, 358), anchor, bounds: toolbar })).toBeNull()
  })

  it('still scrolls a panel inside itself where the clips leave it a row or more', () => {
    const column: FitBox = { top: 0, left: 0, right: 420, bottom: 120 }
    const anchor = box(20, 40, 26, 26)
    const placement = fitPanelInside({ panel: box(20, 70, 160, 200), anchor, bounds: column })
    expect(placement?.maxHeight).toBe(120 - 8 - (66 + 4))
  })
})

describe('intersectBoxes', () => {
  it('keeps the part inside the clip', () => {
    expect(intersectBoxes(WINDOW, { top: 48, left: -10, right: 300, bottom: 500 })).toEqual({
      top: 48,
      left: 0,
      right: 300,
      bottom: 400,
    })
  })
})
