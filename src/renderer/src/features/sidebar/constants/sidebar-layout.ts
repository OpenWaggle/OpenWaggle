export const SIDEBAR_LAYOUT = {
  /**
   * 316px, up from 272px.
   *
   * Two-line rows need it. Measured against the prototype's fixtures, 272px left the title
   * 198px and truncated the second line of the busiest row; 296px was the narrowest width
   * where nothing truncated; 316px is the width the approved design was drawn at and leaves
   * the title 242px.
   */
  WIDTH_CLASS: 'w-79',
}

/**
 * Heights the section layout (`lib/sidebar-section-layout.ts`) works in, matching the classes the
 * rows draw with. A row's height here is the space it takes in its list, the gap under it
 * included, so a section `n` rows tall shows exactly `n`.
 */
export const SIDEBAR_ROW_PX = {
  /** `SidebarSectionHead`, `h-6.5`. */
  heading: 26,
  /** A Pages row, `h-7`. */
  page: 28,
  /** A two-line Session row (`min-h-11` with `py-1.5` around 18px and 16px lines). */
  sessionTwoLine: 48,
  /** A two-line Chat row and the `space-y-0.5` under it. */
  chatTwoLine: 50,
  /** The handle between Chats and its neighbour that sets the height of Chats. */
  chatsResizeHandle: 6,
}

/** Rows Projects keeps under its heading before the short-window rule takes from the others. */
export const SIDEBAR_PROJECTS_MIN_ROWS = 5
/** Rows Pinned shows before it scrolls. */
export const SIDEBAR_PINNED_MAX_ROWS = 5
/** Rows Chats and Pinned keep in a short window, and the shortest Chats can be dragged to. */
export const SIDEBAR_SQUEEZED_MIN_ROWS = 2
