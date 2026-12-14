/** The fields of a porcelain v2 changed entry before its path. */
const CHANGED_ENTRY_FIELDS = 8

/**
 * The entries of `git status --porcelain=v2 -z`. A rename or copy entry ("2 …") is followed by
 * its source path as one more NUL-ended field, which belongs to it and is skipped here.
 */
export function porcelainV2Entries(stdout: string) {
  const entries: string[] = []
  const fields = stdout.split('\0')
  for (let index = 0; index < fields.length; index += 1) {
    const field = fields[index] ?? ''
    if (field.length === 0) continue
    entries.push(field)
    if (field.startsWith('2 ')) index += 1
  }
  return entries
}

/**
 * The submodule a porcelain v2 status entry names when its only change is inside that submodule:
 * modified or untracked files there, with nothing staged and the commit the project records
 * unchanged. Null for any change of the worktree's own, a moved submodule included.
 */
export function changeOnlyInsideSubmodule(entry: string) {
  if (!entry.startsWith('1 ')) return null
  const fields = entry.split(' ')
  const [, state, submodule] = fields
  if (state !== '.M' || submodule?.[0] !== 'S' || submodule[1] !== '.') return null
  return fields.slice(CHANGED_ENTRY_FIELDS).join(' ')
}
