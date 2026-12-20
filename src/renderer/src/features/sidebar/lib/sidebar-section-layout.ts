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
 * Row heights are inputs, one per section, so a section that turns its rows to one line (or back)
 * changes only its own numbers.
 */
export interface SidebarSectionLayoutInput {
  /** Height the sections share, in px. `null` before it is measured: nothing is squeezed. */
  readonly availablePx: number | null
  /** Height of a section heading. */
  readonly headingPx: number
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
    /** The resize handle between Chats and its neighbour. */
    readonly handlePx: number
  }
  readonly projects: { readonly minRows: number; readonly rowPx: number }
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
   * The tallest Chats can be dragged to: the height that, with Pages and Pinned at their full
   * size, still leaves Projects its minimum. `null` before the height is measured.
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

/** Everything but Pages, Pinned and the Chats list: the Chats heading and handle, and Projects. */
function fixedHeight(input: SidebarSectionLayoutInput) {
  const { headingPx, chats, projects } = input
  return headingPx + chats.handlePx + headingPx + projects.minRows * projects.rowPx
}

export function sidebarSectionLayout(input: SidebarSectionLayoutInput) {
  const { pages, pinned, chats, squeezedMinRows } = input
  const fullPinnedRows = Math.min(pinned.count, pinned.maxRows)
  // The handle never reports less than the squeezed minimum, so a stored height below it (kept
  // from when the rows were shorter) draws that minimum too.
  const fullChatsBodyPx = Math.min(
    chats.count * chats.rowPx,
    Math.max(chats.heightPx, squeezedMinRows * chats.rowPx),
  )
  const minChatsBodyPx = Math.min(
    fullChatsBodyPx,
    Math.min(chats.count, squeezedMinRows) * chats.rowPx,
  )
  const minPinnedRows = Math.min(fullPinnedRows, squeezedMinRows)

  let pagesShown = Math.min(pages.total, pages.shownMax)
  let pinnedRows = fullPinnedRows
  let chatsBodyPx = fullChatsBodyPx
  let pagesFoldedForSpace = false

  const fullPagesPx = pagesHeight(input, pagesShown, pages.folded)
  const chatsHeightLimitPx =
    input.availablePx === null
      ? null
      : Math.max(
          minChatsBodyPx,
          squeezedMinRows * chats.rowPx,
          input.availablePx -
            fullPagesPx -
            pinnedHeight(input, fullPinnedRows) -
            fixedHeight(input),
        )

  const total = () =>
    pagesHeight(input, pagesShown, pages.folded || pagesFoldedForSpace) +
    pinnedHeight(input, pinnedRows) +
    chatsBodyPx +
    fixedHeight(input)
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
    chatsHeightLimitPx,
  } satisfies SidebarSectionLayout
}
