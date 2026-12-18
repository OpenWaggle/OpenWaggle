/**
 * The `openwaggle` property of a vault page (#622 decision 24): `always` loads the page at the
 * start of every Session, `never` keeps it out of Memory, anything else leaves it to search.
 */
import type { FrontmatterEdit } from './comb-frontmatter-edit'

export const LOAD_PROPERTY = 'openwaggle'
export const ALWAYS = 'always'
export const NEVER = 'never'

/** The edit that pins a page, or unpins it by removing the property. */
export function pinEdit(pinned: boolean) {
  const edit: FrontmatterEdit = pinned
    ? { path: [LOAD_PROPERTY], value: ALWAYS }
    : { path: [LOAD_PROPERTY] }
  return edit
}
