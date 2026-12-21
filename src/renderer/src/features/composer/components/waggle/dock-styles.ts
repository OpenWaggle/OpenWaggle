/** Shared looks of the Waggle dock's controls: a bordered chip and a quiet text button. */
export const DOCK_CHIP_CLASS =
  'no-drag inline-flex h-6 max-w-full min-w-0 items-center gap-1.5 rounded-md border border-border-light bg-bg px-2 text-xs text-text-primary transition-colors hover:bg-bg-tertiary aria-expanded:bg-bg-tertiary'

export const DOCK_ADD_CHIP_CLASS =
  'no-drag inline-flex h-6 min-w-0 items-center gap-1.5 rounded-md border border-dashed border-border-light px-2 text-xs text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary aria-expanded:bg-bg-hover'

export const DOCK_QUIET_BUTTON_CLASS =
  'no-drag inline-flex h-6 min-w-0 max-w-full items-center gap-1.5 rounded-md px-1.5 text-xs text-text-tertiary transition-colors hover:bg-bg-hover hover:text-text-primary aria-expanded:bg-bg-hover aria-expanded:text-text-primary'

export const DOCK_MODE_BUTTON_CLASS =
  'no-drag inline-flex h-6 shrink-0 items-center gap-1.5 rounded-md px-1.5 text-xs font-medium text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary aria-expanded:bg-bg-hover aria-expanded:text-text-primary'

export const DOCK_POPOVER_CLASS = 'w-64 p-1.5'
export const DOCK_WIDE_POPOVER_CLASS = 'w-80 p-1.5'

export const DOCK_POPOVER_LABEL_CLASS = 'px-2.5 pt-1 pb-1 text-xs font-medium text-text-muted'
export const DOCK_FIELD_CLASS = 'flex items-center justify-between gap-3 px-2.5 py-1.5 text-xs'
/** A field whose control needs the whole row: the label above, the control below. */
export const DOCK_STACKED_FIELD_CLASS = 'flex flex-col gap-1.5 px-2.5 py-1.5 text-xs'
export const DOCK_SEPARATOR_CLASS = 'mx-1 my-1 h-px bg-border'
