/**
 * How far `shown` runs past `room` vertically: negative above it, positive below, 0 inside. One
 * taller than the room is shown from its top, so its start shows: a five-line choice in a 136px
 * list had its radio scrolled above it.
 */
export function overflowPast(shown: DOMRect, room: DOMRect) {
  if (shown.top < room.top || shown.height > room.height) return shown.top - room.top
  return Math.max(0, shown.bottom - room.bottom)
}
