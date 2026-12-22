/** Shared looks of the Waggle band's controls: a bordered chip and a quiet text button. */
export const DOCK_CHIP_CLASS =
  'no-drag inline-flex h-6 max-w-full min-w-0 items-center gap-1.5 rounded-md border border-border-light bg-bg px-2 text-xs text-text-primary transition-colors hover:bg-bg-tertiary aria-expanded:bg-bg-tertiary'

/** A model chip: its name truncates at 120px so three fit in the band's one line. */
export const DOCK_MODEL_CHIP_CLASS =
  'no-drag inline-flex h-6 max-w-30 min-w-0 items-center gap-1.5 rounded-md border border-border-light bg-bg px-2 text-xs text-text-primary transition-colors hover:bg-bg-tertiary aria-expanded:bg-bg-tertiary'

export const DOCK_ADD_CHIP_CLASS =
  'no-drag inline-flex h-6 min-w-0 items-center gap-1.5 rounded-md border border-dashed border-border-light px-2 text-xs text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary aria-expanded:bg-bg-hover'

/** The add button once models are there: an icon, so it takes little of the line. */
export const DOCK_ADD_ICON_CLASS =
  'no-drag inline-flex h-6 shrink-0 min-w-0 items-center rounded-md border border-dashed border-border-light px-1.5 text-xs text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary aria-expanded:bg-bg-hover'

export const DOCK_QUIET_BUTTON_CLASS =
  'no-drag inline-flex h-6 min-w-0 max-w-full items-center gap-1.5 rounded-md px-1.5 text-xs text-text-tertiary transition-colors hover:bg-bg-hover hover:text-text-primary aria-expanded:bg-bg-hover aria-expanded:text-text-primary'

export const DOCK_MODE_BUTTON_CLASS =
  'no-drag inline-flex h-6 shrink-0 items-center gap-1.5 rounded-md px-1.5 text-xs font-medium text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary aria-expanded:bg-bg-hover aria-expanded:text-text-primary'

export const DOCK_POPOVER_CLASS = 'w-64 p-1.5'
export const DOCK_WIDE_POPOVER_CLASS = 'w-80 p-1.5'

export const DOCK_POPOVER_LABEL_CLASS = 'px-2.5 pt-1 pb-1 text-xs font-medium text-text-muted'
export const DOCK_FIELD_CLASS = 'flex items-center justify-between gap-3 px-2.5 py-1.5 text-xs'
export const DOCK_SEPARATOR_CLASS = 'mx-1 my-1 h-px bg-border'
