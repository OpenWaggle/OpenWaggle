/*
 * How many model chips of a Parallel Waggle band fit in its one line. A chip's name truncates, so
 * this is a budget, not a measurement: the band's width less the controls that never leave it,
 * divided by the room a chip may take.
 *
 * The composer is at most about 700px wide, which leaves the band 674px: three chips and the "+N" that
 * holds the rest fit there.
 */

/**
 * The mode button, the divider, Add, Lineups and Add prompt variant (icons), and Fuse, with the
 * gaps between them.
 */
const FIXED_CONTROLS_PX = 318
/** A chip at its widest (`max-w-25`, 100px) and the gap after it. */
const CHIP_SLOT_PX = 104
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
