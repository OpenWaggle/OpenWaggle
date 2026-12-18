export const SIDEBAR_LAYOUT = {
  /**
   * 316px, up from 272px.
   *
   * Chosen for the two-line row, which "Detailed rows" still draws. Measured against the
   * prototype's fixtures, 272px left the title 198px and truncated the second line of the busiest
   * row; 296px was the narrowest width where nothing truncated; 316px is the width the approved
   * design was drawn at and leaves the title 242px. A one-line row gives part of that width to its
   * time and a Queen's Worker count.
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
  /**
   * A one-line Session row: `py-1.5` (6px + 6px) around its 18px title line (`h-4.5`). Pinned
   * stacks its rows with no gap, so five are 150px. Projects puts
   * 2px between rows and has project headings among them, so its minimum is "about five rows".
   */
  sessionOneLine: 30,
  /** A one-line Chat row and the `space-y-0.5` (2px) under it. */
  chatOneLine: 32,
  /**
   * A two-line Session row ("Detailed rows"): `py-1.5` (6px + 6px) around the 18px title line,
   * the `gap-0.5` (2px) between the lines and the 16px second line (`h-4`).
   */
  sessionTwoLine: 48,
  /** A two-line Chat row and the `space-y-0.5` (2px) under it. */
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

/** The height one Session row takes in Pinned or Projects, as its section's "Detailed rows" draws it. */
export function sidebarSessionRowPx(detailed: boolean) {
  return detailed ? SIDEBAR_ROW_PX.sessionTwoLine : SIDEBAR_ROW_PX.sessionOneLine
}

/** The height one Chat row takes, the gap under it included, as "Detailed rows" in Chats draws it. */
export function sidebarChatRowPx(detailed: boolean) {
  return detailed ? SIDEBAR_ROW_PX.chatTwoLine : SIDEBAR_ROW_PX.chatOneLine
}
