/*
 * A narrow detail (under 36rem, the header's own width) folds the header's secondary facts, its
 * repository and update time, reviewers and labels, behind a Details toggle, so the request's
 * state, branches, actions and merge verdict stay in view above the tabs. The header is the
 * `header` container and group; its `data-details` says whether the toggle is open.
 */

/** On a part the toggle folds: hidden on a narrow header while Details is closed. */
export const FOLDS_ON_NARROW = '@max-xl/header:group-data-[details=closed]/header:hidden'

/** On the Details toggle: shown only where the header folds. */
export const ONLY_NARROW = '@xl/header:hidden'
