import { pathListDelimiter } from '../platform/platform-info'
import type { SubmoduleCarry } from './workspace-handoff-submodule-carry'
import { submoduleGit } from './workspace-handoff-submodule-state'

/*
 * Before a carry's first write the target's repository of a submodule does not have the
 * handoff's commits yet: the carry fetches them. What is read before that, in the target's
 * repository, reads them from the source's objects, which Git takes beside the repository's own
 * for one command. Nothing is fetched or written for it.
 */

/** A folder as one entry of a list of folders Git reads from its environment. */
function listed(folder: string) {
  // Git takes an entry in double quotes whole, with `\` before a quote or a backslash in it.
  // Git splits the list at the system's delimiter: `;` on Windows, `:` elsewhere.
  return folder.includes(pathListDelimiter())
    ? `"${folder.replaceAll(/["\\]/gu, String.raw`\$&`)}"`
    : folder
}

/**
 * The environment under which a Git command in the target's repository of the submodule also
 * reads the objects of the source's; null when the source's cannot be found.
 */
export async function withSourceObjects(carry: SubmoduleCarry) {
  const objects = await submoduleGit(carry.entry.gitDir, [
    ...['rev-parse', '--path-format=absolute', '--git-path', 'objects'],
  ])
  if (objects.code !== 0) return null
  return { GIT_ALTERNATE_OBJECT_DIRECTORIES: listed(objects.stdout.trim()) }
}
