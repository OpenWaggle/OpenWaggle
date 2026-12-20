import { describe, expect, it } from 'vitest'
import { SIDEBAR_ROW_PX } from '../../constants/sidebar-layout'
import { type SidebarSectionLayoutInput, sidebarSectionLayout } from '../sidebar-section-layout'

/*
 * Heights as the sidebar draws them with "Detailed rows" on: 26px headings, 28px page rows,
 * two-line Session rows (48px, 50px with the gap under a Chat), a 6px handle. With nine pages, seven pins and eight
 * Chats at the default five-row height, the sections want 1,008px:
 *   Pages 26 + 6 × 28 = 194, Pinned 26 + 5 × 48 = 266, Chats 26 + 250 + 6 = 282,
 *   Projects at its minimum 26 + 5 × 48 = 266.
 */
const FULL_PX = 1008

function input(overrides: Partial<SidebarSectionLayoutInput> = {}) {
  return {
    availablePx: null,
    headingPx: 26,
    squeezedMinRows: 2,
    pages: { total: 9, shownMax: 5, rowPx: 28, folded: false },
    pinned: { count: 7, maxRows: 5, rowPx: 48 },
    chats: { count: 8, heightPx: 250, rowPx: 50, handlePx: 6, folded: false },
    projects: { minRows: 5, rowPx: 48, folded: false },
    ...overrides,
  } satisfies SidebarSectionLayoutInput
}

const at = (availablePx: number, overrides: Partial<SidebarSectionLayoutInput> = {}) =>
  sidebarSectionLayout(input({ ...overrides, availablePx }))

/** What the sections take, as the layout sizes them, with Projects at its minimum. */
function usedPx(layout: ReturnType<typeof sidebarSectionLayout>) {
  const pages = layout.pagesFolded ? 26 : 26 + (layout.pagesShown + (layout.pagesMore ? 1 : 0)) * 28
  return pages + 26 + layout.pinnedRows * 48 + 26 + layout.chatsBodyPx + 6 + 26 + 5 * 48
}

describe('sidebarSectionLayout', () => {
  it('squeezes nothing before the height is measured', () => {
    expect(sidebarSectionLayout(input())).toMatchObject({
      pagesShown: 5,
      pagesMore: true,
      pagesFolded: false,
      pinnedRows: 5,
      chatsBodyPx: 250,
      chatsHeightLimitPx: null,
    })
  })

  it('shows every section at full size when the window has room', () => {
    for (const height of [FULL_PX, 1100, 1400]) {
      expect(at(height)).toMatchObject({
        pagesShown: 5,
        pagesFolded: false,
        pinnedRows: 5,
        chatsBodyPx: 250,
      })
    }
  })

  it('moves the last shown page into More first, one row at a time', () => {
    expect(at(FULL_PX - 1).pagesShown).toBe(4)
    expect(at(FULL_PX - 28).pagesShown).toBe(4)
    expect(at(FULL_PX - 29).pagesShown).toBe(3)
    // Down to the More row alone, while Chats and Pinned keep every row.
    expect(at(FULL_PX - 140)).toMatchObject({ pagesShown: 0, pagesMore: true, chatsBodyPx: 250 })
  })

  it('then takes rows from Chats, down to two', () => {
    expect(at(FULL_PX - 141)).toMatchObject({ pagesShown: 0, chatsBodyPx: 200, pinnedRows: 5 })
    expect(at(FULL_PX - 290)).toMatchObject({ chatsBodyPx: 100, pinnedRows: 5 })
  })

  it('then from Pinned, down to two, and last folds Pages to its heading', () => {
    expect(at(FULL_PX - 291)).toMatchObject({ chatsBodyPx: 100, pinnedRows: 4 })
    // 600px: the window's minimum height, were the sections given all of it.
    expect(at(600)).toMatchObject({ pagesShown: 0, chatsBodyPx: 100, pinnedRows: 2 })
    expect(at(600).pagesFolded).toBe(false)
    expect(at(FULL_PX - 434)).toMatchObject({ pinnedRows: 2, pagesFolded: false })
    expect(at(FULL_PX - 435)).toMatchObject({ pinnedRows: 2, pagesFolded: true })
    expect(at(FULL_PX - 435).pagesFoldedForSpace).toBe(true)
  })

  /*
   * Every height from the window's minimum up: the order holds at each one, the rows come back in
   * the reverse order as the height grows, and Projects keeps its minimum wherever the others can
   * still give.
   */
  it('takes in order and gives back in reverse across heights from 600px up', () => {
    let previous = at(600)
    for (let height = 600; height <= 1200; height += 1) {
      const layout = at(height)
      if (layout.chatsBodyPx < 250) expect(layout.pagesShown).toBe(0)
      if (layout.pinnedRows < 5) expect(layout.chatsBodyPx).toBe(100)
      if (layout.pagesFolded) expect(layout.pinnedRows).toBe(2)
      expect(usedPx(layout)).toBeLessThanOrEqual(height)

      expect(layout.pagesShown).toBeGreaterThanOrEqual(previous.pagesShown)
      expect(layout.chatsBodyPx).toBeGreaterThanOrEqual(previous.chatsBodyPx)
      expect(layout.pinnedRows).toBeGreaterThanOrEqual(previous.pinnedRows)
      // Chats gives back before Pages: no page row returns while Chats is short of its height.
      if (layout.pagesShown > 0) expect(layout.chatsBodyPx).toBe(250)
      if (layout.chatsBodyPx > 100) expect(layout.pinnedRows).toBe(5)
      previous = layout
    }
    expect(previous).toMatchObject({ pagesShown: 5, pinnedRows: 5, chatsBodyPx: 250 })
  })

  it('leaves Projects short only when everything else is at its least', () => {
    const layout = at(400)
    expect(layout).toMatchObject({ pagesFolded: true, pinnedRows: 2, chatsBodyPx: 100 })
    expect(usedPx(layout)).toBeGreaterThan(400)
  })

  it('keeps the person’s fold of Pages, and squeezes the lists without touching Pages', () => {
    const layout = at(FULL_PX - 200, { pages: { total: 9, shownMax: 5, rowPx: 28, folded: true } })
    // Pages already gave its 168px by being folded, so Chats gives the rest.
    expect(layout).toMatchObject({ pagesFolded: true, pagesFoldedForSpace: false, pagesShown: 5 })
    expect(layout.chatsBodyPx).toBe(200)
  })

  it('draws no More row when every page fits above it', () => {
    const pages = { total: 5, shownMax: 5, rowPx: 28, folded: false }
    // Pages is 26 + 5 × 28 = 166px, so the sections want 980px.
    expect(at(980, { pages })).toMatchObject({ pagesShown: 5, pagesMore: false })
    // Moving one row into More adds the More row, so it takes two rows to gain one.
    expect(at(979, { pages })).toMatchObject({ pagesShown: 3, pagesMore: true })
  })

  it('gives Chats only the height of its rows, and Pinned nothing with no pin', () => {
    const layout = at(FULL_PX, {
      pinned: { count: 0, maxRows: 5, rowPx: 48 },
      chats: { count: 3, heightPx: 250, rowPx: 50, handlePx: 6, folded: false },
    })
    expect(layout).toMatchObject({ pinnedRows: 0, chatsBodyPx: 150, pagesShown: 5 })
  })

  it('draws two rows of Chats when the stored height is less', () => {
    const chats = { count: 6, heightPx: 40, rowPx: 50, handlePx: 6, folded: false }
    expect(at(FULL_PX, { chats }).chatsBodyPx).toBe(100)
    expect(at(FULL_PX, { chats: { ...chats, count: 1 } }).chatsBodyPx).toBe(50)
  })

  it('never squeezes Chats or Pinned below what they hold', () => {
    const layout = at(300, {
      pinned: { count: 1, maxRows: 5, rowPx: 48 },
      chats: { count: 1, heightPx: 250, rowPx: 50, handlePx: 6, folded: false },
    })
    expect(layout).toMatchObject({ pinnedRows: 1, chatsBodyPx: 50, pagesFolded: true })
  })

  it('works in the row heights it is given, so one-line rows fit more', () => {
    const oneLine = {
      pinned: { count: 7, maxRows: 5, rowPx: SIDEBAR_ROW_PX.sessionOneLine },
      chats: {
        count: 7,
        heightPx: 250,
        rowPx: SIDEBAR_ROW_PX.chatOneLine,
        handlePx: 6,
        folded: false,
      },
      projects: { minRows: 5, rowPx: SIDEBAR_ROW_PX.sessionOneLine, folded: false },
    }
    // 194 + (26 + 5 × 30) + (26 + 7 × 32 + 6) + (26 + 5 × 30) = 802: seven one-line Chats fit in
    // the 250px that holds five two-line ones.
    expect(at(802, oneLine)).toMatchObject({ pagesShown: 5, pinnedRows: 5, chatsBodyPx: 224 })
    expect(at(801, oneLine).pagesShown).toBe(4)
  })

  it('sizes each section by its own rows, so one section turning two-line leaves the others', () => {
    const pinnedTwoLine = {
      pinned: { count: 7, maxRows: 5, rowPx: SIDEBAR_ROW_PX.sessionTwoLine },
      chats: {
        count: 2,
        heightPx: 250,
        rowPx: SIDEBAR_ROW_PX.chatOneLine,
        handlePx: 6,
        folded: false,
      },
      projects: { minRows: 5, rowPx: SIDEBAR_ROW_PX.sessionOneLine, folded: false },
    }
    // Pinned is 26 + 5 × 48 = 266 and Chats 26 + 2 × 32 + 6 = 96.
    expect(at(194 + 266 + 96 + 176, pinnedTwoLine)).toMatchObject({
      pagesShown: 5,
      pinnedRows: 5,
      chatsBodyPx: 64,
    })
  })

  it('lets Chats be dragged to what leaves Projects its minimum with the others at full size', () => {
    expect(at(1100).chatsHeightLimitPx).toBe(1100 - 194 - 266 - 298)
    // Never below the two rows a short window leaves it.
    expect(at(600).chatsHeightLimitPx).toBe(100)
  })
})

/*
 * The person's folds of Projects and Chats (option A): a folded section is its heading alone.
 * Pages 194 + Pinned 266 leave Chats the height less the two headings, 52px, with no handle.
 */
describe('sidebarSectionLayout with Projects or Chats folded', () => {
  const chats = (count: number, heightPx = 250) => ({
    count,
    heightPx,
    rowPx: 50,
    handlePx: 6,
    folded: false,
  })
  const projectsFolded = { projects: { minRows: 5, rowPx: 48, folded: true } }
  const chatsFolded = { chats: { ...chats(8), folded: true } }

  it('gives Chats the height folded Projects frees, up to its rows, whatever height was dragged', () => {
    // Room for Chats at 1,008px: 1008 − 460 − 52 = 496px.
    for (const heightPx of [40, 250, 900]) {
      expect(at(FULL_PX, { ...projectsFolded, chats: chats(20, heightPx) })).toMatchObject({
        pagesShown: 5,
        pinnedRows: 5,
        chatsBodyPx: 496,
        chatsResizable: false,
        chatsHeightLimitPx: null,
      })
    }
    // Eight rows are 400px: no taller than its rows.
    expect(at(FULL_PX, { ...projectsFolded, chats: chats(8) }).chatsBodyPx).toBe(400)
  })

  it('keeps the short-window order for what remains under folded Projects', () => {
    // At 500px Chats is down to its two rows, and Pages gives rows into More until it fits.
    expect(at(500, { ...projectsFolded, chats: chats(20) })).toMatchObject({
      pagesShown: 1,
      pinnedRows: 5,
      chatsBodyPx: 100,
    })
    let previous = at(400, { ...projectsFolded, chats: chats(20) })
    // Each regime the checks below cover is reached somewhere in the range.
    const reached = { pinnedFull: 0, chatsFilling: 0, pagesShowing: 0 }
    for (let height = 400; height <= 1400; height += 1) {
      const layout = at(height, { ...projectsFolded, chats: chats(20) })
      const pagesPx = layout.pagesFolded
        ? 26
        : 26 + (layout.pagesShown + (layout.pagesMore ? 1 : 0)) * 28
      const usedPx = pagesPx + 26 + layout.pinnedRows * 48 + 52 + layout.chatsBodyPx
      if (layout.pinnedRows > 2) {
        reached.pinnedFull += 1
        expect(usedPx).toBeLessThanOrEqual(height)
      }
      // Chats fills the room exactly once nothing else is short of its size.
      if (layout.chatsBodyPx > 100) {
        reached.chatsFilling += 1
        expect(usedPx).toBe(height)
      }
      if (layout.pagesShown > 0) {
        reached.pagesShowing += 1
        expect(layout.chatsBodyPx).toBeGreaterThanOrEqual(100)
      }
      expect(layout.chatsBodyPx).toBeGreaterThanOrEqual(previous.chatsBodyPx)
      expect(layout.pagesShown).toBeGreaterThanOrEqual(previous.pagesShown)
      previous = layout
    }
    expect(reached.pinnedFull).toBeGreaterThan(0)
    expect(reached.chatsFilling).toBeGreaterThan(0)
    expect(reached.pagesShowing).toBeGreaterThan(0)
  })

  it('leaves folded Chats its heading alone, and Projects the spare height, with no handle', () => {
    // Chats gives back its 250px list and 6px handle, so 752px holds the rest at full size.
    expect(at(FULL_PX - 256, chatsFolded)).toMatchObject({
      pagesShown: 5,
      pinnedRows: 5,
      chatsBodyPx: 0,
      chatsResizable: false,
      chatsHeightLimitPx: null,
    })
    expect(at(FULL_PX - 257, chatsFolded).pagesShown).toBe(4)
  })

  it('stacks both headings when both are folded', () => {
    // 460 + 52 = 512px at full size; at 399px Pages is down to the More row alone (372px).
    expect(at(512, { ...projectsFolded, ...chatsFolded })).toMatchObject({
      pagesShown: 5,
      chatsBodyPx: 0,
    })
    expect(at(399, { ...projectsFolded, ...chatsFolded })).toMatchObject({
      pagesShown: 0,
      pinnedRows: 5,
      chatsBodyPx: 0,
    })
  })

  it('offers the handle only while Chats has rows and neither section is folded', () => {
    expect(at(FULL_PX).chatsResizable).toBe(true)
    expect(at(FULL_PX, { chats: chats(0) })).toMatchObject({
      chatsResizable: false,
      chatsHeightLimitPx: null,
    })
  })
})
