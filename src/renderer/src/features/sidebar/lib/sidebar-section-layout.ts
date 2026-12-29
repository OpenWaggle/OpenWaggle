/**
 * How tall each sidebar section may be (ADR 0093, decision 9 of `docs/specs/sidebar-sections.md`).
 *
 * Projects takes the spare height and keeps a minimum: its heading and `projects.minRows` rows.
 * When the sections do not fit with that minimum, space is taken in a fixed order, a row at a
 * time: Pages moves its last shown rows into More, down to the More row alone; then Chats loses
 * rows down to `squeezedMinRows`; then Pinned does the same; last, Pages folds to its heading.
 * A taller window gives the rows back in the reverse order, because the result depends only on
 * the height. The person's page order and their own fold of Pages are inputs, never changed here.
 *
 * The person can fold Projects and Chats to their headings too. A folded Projects is its heading
 * alone and keeps no minimum; Chats then fills the height it leaves, up to its rows, in place of the
 * height the person dragged, and has no handle. A folded Chats is its heading alone, with no
 * handle, and Projects keeps the spare height as before. The dragged height is an input here and
 * is never changed, so it comes back when Projects unfolds.
 *
 * Row heights are inputs, one per section, so a section that turns its rows to one line (or back)
 * changes only its own numbers.
 */
export interface SidebarSectionLayoutInput {
  /** Height the sections share, in px. `null` before it is measured: nothing is squeezed. */
  readonly availablePx: number | null
  /** Height of a section heading. */
  readonly headingPx: number
  /** Height of the single-line Search + actions toolbar below Pages, in px. */
  readonly toolbarPx?: number
  /** Rows Chats and Pinned keep before Pages folds. */
  readonly squeezedMinRows: number
  readonly pages: {
    readonly total: number
    /** Rows shown above More when there is room. */
    readonly shownMax: number
    readonly rowPx: number
    /** The person folded Pages themselves. */
    readonly folded: boolean
  }
  readonly pinned: { readonly count: number; readonly maxRows: number; readonly rowPx: number }
  readonly chats: {
    readonly count: number
    /** The height the person gave Chats. */
    readonly heightPx: number
    readonly rowPx: number
    /** The resize handle between Chats and its neighbour, when it is drawn. */
    readonly handlePx: number
    /** The person folded Chats to its heading. */
    readonly folded: boolean
  }
  readonly projects: {
    readonly minRows: number
    readonly rowPx: number
    /** The person folded Projects to its heading. */
    readonly folded: boolean
  }
}

export interface SidebarSectionLayout {
  /** Page rows shown above the More row. */
  readonly pagesShown: number
  /** A More row is drawn, holding `total - pagesShown` pages. */
  readonly pagesMore: boolean
  /** Pages shows only its heading, by the person's choice or for lack of room. */
  readonly pagesFolded: boolean
  /** Pages is folded for lack of room, while the person left it open. */
  readonly pagesFoldedForSpace: boolean
  /** Pinned rows shown before Pinned scrolls; 0 when nothing is pinned. */
  readonly pinnedRows: number
  /** The most the Chats list grows to before it scrolls. */
  readonly chatsBodyPx: number
  /**
   * Chats has a handle to drag: it has rows, and neither it nor Projects is folded. Folded Projects
   * leaves Chats the spare height, so there is nothing to drag.
   */
  readonly chatsResizable: boolean
  /**
   * The tallest Chats can be dragged to: the height that, with Pages and Pinned at their full
   * size, still leaves Projects its minimum. `null` before the height is measured, and while Chats
   * has no handle.
   */
  readonly chatsHeightLimitPx: number | null
}

function pagesHeight(input: SidebarSectionLayoutInput, shown: number, folded: boolean) {
  const { headingPx, pages } = input
  if (folded || pages.total === 0) return headingPx
  const moreRow = shown < pages.total ? 1 : 0
  return headingPx + (shown + moreRow) * pages.rowPx
}

function pinnedHeight(input: SidebarSectionLayoutInput, rows: number) {
  return input.pinned.count === 0 ? 0 : input.headingPx + rows * input.pinned.rowPx
}

/**
 * Everything but Pages, Pinned and the Chats list: the Chats heading and handle, and Projects, its
 * heading alone when folded.
 */
function fixedHeight(input: SidebarSectionLayoutInput, chatsResizable: boolean) {
  const { headingPx, chats, projects } = input
  const projectsBodyPx = projects.folded ? 0 : projects.minRows * projects.rowPx
  return (
    (input.toolbarPx ?? 0) +
    headingPx +
    (chatsResizable ? chats.handlePx : 0) +
    headingPx +
    projectsBodyPx
  )
}

/**
 * The Chats list at full size. Open, it is the dragged height, never under the squeezed minimum,
 * which the handle never reports less than: a stored height below it (kept from when the rows
 * were shorter) draws that minimum too. With Projects folded it is the room the other sections
 * leave instead, down to the same minimum. Either way no taller than its rows.
 */
function fullChatsBodyHeight(input: SidebarSectionLayoutInput, roomPx: number | null) {
  const { chats, projects, squeezedMinRows } = input
  if (chats.folded) return 0
  const rowsPx = chats.count * chats.rowPx
  const leastPx = squeezedMinRows * chats.rowPx
  if (!projects.folded) return Math.min(rowsPx, Math.max(chats.heightPx, leastPx))
  return roomPx === null ? rowsPx : Math.min(rowsPx, Math.max(leastPx, roomPx))
}

/** The tallest Chats can be dragged to, never under the rows a short window leaves it. */
function chatsHeightLimit(
  input: SidebarSectionLayoutInput,
  roomPx: number | null,
  minChatsBodyPx: number,
) {
  if (roomPx === null) return null
  return Math.max(minChatsBodyPx, input.squeezedMinRows * input.chats.rowPx, roomPx)
}

export function sidebarSectionLayout(input: SidebarSectionLayoutInput) {
  const { pages, pinned, chats, projects, squeezedMinRows } = input
  const chatsResizable = chats.count > 0 && !chats.folded && !projects.folded
  const fullPinnedRows = Math.min(pinned.count, pinned.maxRows)
  const minPinnedRows = Math.min(fullPinnedRows, squeezedMinRows)

  let pagesShown = Math.min(pages.total, pages.shownMax)
  let pinnedRows = fullPinnedRows
  let pagesFoldedForSpace = false

  // What Chats has with Pages and Pinned at full size and Projects at its minimum.
  const roomPx =
    input.availablePx === null
      ? null
      : input.availablePx -
        pagesHeight(input, pagesShown, pages.folded) -
        pinnedHeight(input, fullPinnedRows) -
        fixedHeight(input, chatsResizable)
  const fullChatsBodyPx = fullChatsBodyHeight(input, roomPx)
  const minChatsBodyPx = Math.min(
    fullChatsBodyPx,
    Math.min(chats.count, squeezedMinRows) * chats.rowPx,
  )
  let chatsBodyPx = fullChatsBodyPx
  const chatsHeightLimitPx = chatsResizable ? chatsHeightLimit(input, roomPx, minChatsBodyPx) : null

  const total = () =>
    pagesHeight(input, pagesShown, pages.folded || pagesFoldedForSpace) +
    pinnedHeight(input, pinnedRows) +
    chatsBodyPx +
    fixedHeight(input, chatsResizable)
  const fits = () => input.availablePx === null || total() <= input.availablePx

  while (!fits() && !pages.folded && pagesShown > 0) pagesShown -= 1
  while (!fits() && chatsBodyPx > minChatsBodyPx) {
    chatsBodyPx = Math.max(minChatsBodyPx, chatsBodyPx - chats.rowPx)
  }
  while (!fits() && pinnedRows > minPinnedRows) pinnedRows -= 1
  if (!fits() && !pages.folded) pagesFoldedForSpace = true

  return {
    pagesShown,
    pagesMore: pagesShown < pages.total,
    pagesFolded: pages.folded || pagesFoldedForSpace,
    pagesFoldedForSpace,
    pinnedRows,
    chatsBodyPx,
    chatsResizable,
    chatsHeightLimitPx,
  } satisfies SidebarSectionLayout
}
