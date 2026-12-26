/*
 * The look of a secondary button that cannot act now (`aria-disabled`, so it keeps focus and its
 * reason): its text quieter, no hover highlight and the plain cursor, so it reads as off without
 * the half-transparent text that a native `disabled` gets, which is hard to read in both themes.
 */
export const OFF_CONTROL_CLASS =
  'aria-disabled:cursor-default aria-disabled:text-text-tertiary aria-disabled:hover:bg-bg aria-disabled:hover:text-text-tertiary'
