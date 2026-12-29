import { match } from '@openwaggle/ts-match'

export type SidebarRowDensity = 'oneline' | 'compact' | 'card'

/** A branch's row, whose actions keep focus on the next branch when it is archived. */
export const SIDEBAR_BRANCH_ROW_SELECTOR = '[data-sidebar-branch-row]'

export const SIDEBAR_LAYOUT = {
  /**
   * 316px, up from 272px.
   *
   * With flush 9px card padding (ADR 0093, 2026-12-27 amendment), 316px leaves ~286px for full
   * session titles and non-colliding branch/PR/Hive telemetry.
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
  /** `SidebarToolbar` between Pages and the session lists, `h-11` (`44px`). */
  toolbar: 44,
  /** A one-line Session row: flush padding around its 18px title line. */
  sessionOneLine: 30,
  /** A one-line Chat row and the gap under it. */
  chatOneLine: 32,
  /** A Compact Card (2-zone) Session row with its 4px card gap. */
  sessionTwoLine: 52,
  /** A Compact Card Chat row with its gap. */
  chatTwoLine: 54,
  /** A 3-Zone Card Session row (status strip + title + telemetry bar) with its 4px gap. */
  sessionCard: 68,
  /** A 3-Zone Card Chat row with its gap. */
  chatCard: 68,
  /** The handle between Chats and its neighbour that sets the height of Chats. */
  chatsResizeHandle: 6,
}

/** Rows Projects keeps under its heading before the short-window rule takes from the others. */
export const SIDEBAR_PROJECTS_MIN_ROWS = 4
/** Rows Pinned shows before it scrolls. */
export const SIDEBAR_PINNED_MAX_ROWS = 5
/** Rows Chats and Pinned keep in a short window, and the shortest Chats can be dragged to. */
export const SIDEBAR_SQUEEZED_MIN_ROWS = 2

/** The height one Session row takes in Pinned or Projects, as its section's row style draws it. */
export function sidebarSessionRowPx(densityOrDetailed: SidebarRowDensity | boolean) {
  if (typeof densityOrDetailed === 'boolean') {
    return densityOrDetailed ? SIDEBAR_ROW_PX.sessionTwoLine : SIDEBAR_ROW_PX.sessionOneLine
  }
  return match(densityOrDetailed)
    .with('oneline', () => SIDEBAR_ROW_PX.sessionOneLine)
    .with('compact', () => SIDEBAR_ROW_PX.sessionTwoLine)
    .with('card', () => SIDEBAR_ROW_PX.sessionCard)
    .exhaustive()
}

/** The height one Chat row takes, the gap under it included, as Chats' row style draws it. */
export function sidebarChatRowPx(densityOrDetailed: SidebarRowDensity | boolean) {
  if (typeof densityOrDetailed === 'boolean') {
    return densityOrDetailed ? SIDEBAR_ROW_PX.chatTwoLine : SIDEBAR_ROW_PX.chatOneLine
  }
  return match(densityOrDetailed)
    .with('oneline', () => SIDEBAR_ROW_PX.chatOneLine)
    .with('compact', () => SIDEBAR_ROW_PX.chatTwoLine)
    .with('card', () => SIDEBAR_ROW_PX.chatCard)
    .exhaustive()
}
