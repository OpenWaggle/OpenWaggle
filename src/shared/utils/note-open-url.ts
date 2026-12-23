/** The last C0 control code, then space: a URL parser strips or encodes them. */
const LAST_SPACE_OR_CONTROL_CODE = 0x20
const DELETE_CODE = 0x7f

/**
 * Whether a note link holds a C0 control character, a space or DEL anywhere. A URL parser strips
 * or encodes some of them, so such a link is refused rather than repaired (Q53).
 */
export function hasUnsafeNoteUrlCharacter(url: string) {
  for (let index = 0; index < url.length; index += 1) {
    const code = url.charCodeAt(index)
    if (code <= LAST_SPACE_OR_CONTROL_CODE || code === DELETE_CODE) return true
  }
  return false
}
