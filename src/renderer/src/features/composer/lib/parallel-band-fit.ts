/*
 * How many model chips of a Parallel Waggle band fit in its one line. A chip's name truncates, so
 * this is a budget, not a measurement: the band's width less the controls that never leave it,
 * divided by the room a chip typically takes.
 *
 * The composer is about 680px wide at most, which leaves its band about 652px (measured in the
 * hidden app at 1200x800): three chips fit there with room to spare, and with more models the
 * rest fold into one "+N" chip after the third. A chip may grow to its `max-w-30` (120px) before
 * its name truncates. The row never wraps, so a chip wider than its slot only shrinks the others.
 */

/**
 * The mode button, the divider, Add, Lineups and Add prompt variant (icons), and Fuse, with the
 * gaps between them: about 270px measured, with some slack.
 */
const FIXED_CONTROLS_PX = 290
/** A chip as wide as a typical name makes it (about 90px) with room to grow, and the gap. */
const CHIP_SLOT_PX = 100
/** The "+N" chip and its gap. */
const OVERFLOW_CHIP_PX = 40

/**
 * The number of chips to show in a band `bandWidth` wide, for `count` models. Every chip shows
 * while the width is unknown (0) or they all fit. Otherwise the rest fold into a "+N" chip.
 */
export function visibleModelChips(bandWidth: number, count: number) {
  if (bandWidth <= 0) return count
  const room = bandWidth - FIXED_CONTROLS_PX
  if (Math.floor(room / CHIP_SLOT_PX) >= count) return count
  return Math.max(0, Math.floor((room - OVERFLOW_CHIP_PX) / CHIP_SLOT_PX))
}
