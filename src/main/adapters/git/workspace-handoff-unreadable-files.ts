import { missingFilterPrograms, missingFilterSentence } from './workspace-handoff-required-filters'
import {
  checkoutRoot,
  indexedSubmodulePaths,
  submoduleFolder,
  submoduleGit,
} from './workspace-handoff-submodule-state'

/*
 * Git reads a checkout's files through their filters, and stops when a required filter has no
 * program (Git LFS without `git-lfs`). For a file of a submodule it stops there too: `git add`
 * in the project runs `git status` in each submodule, and says only that it failed. The refusal
 * then names the checkout whose files could not be read, a submodule by its path.
 */

/** How a refusal names the checkout whose files could not be read. */
export interface UnreadableFilesNames {
  /** The checkout itself. "this Workspace" when not given. */
  readonly checkout?: string
  /** The same checkout where one of its submodules is named in it: `checkout` when not given. */
  readonly around?: string
}

/** The first submodule of a checkout that Git cannot read for a filter program that is missing. */
async function submoduleGitCannotRead(workingPath: string) {
  const [root, paths] = await Promise.all([
    checkoutRoot(workingPath),
    indexedSubmodulePaths(workingPath),
  ])
  const found = await Promise.all(
    paths.map(async (submodulePath) => {
      const folder = submoduleFolder(root, submodulePath)
      const located = await submoduleGit(folder, ['rev-parse', '--git-dir'])
      if (located.code !== 0) return null
      // What Git itself runs there when it reads the project's files.
      const read = await submoduleGit(folder, ['status', '--porcelain=2'])
      if (read.code === 0) return null
      const [missing] = await missingFilterPrograms(folder, 'clean', submoduleGit)
      return missing ? { path: submodulePath, missing } : null
    }),
  )
  return found.find((submodule) => submodule !== null) ?? null
}

/**
 * The refusal for a checkout whose files Git could not read, when a required filter's program is
 * missing there or in one of its submodules, or null when every program is found.
 */
export async function unreadableFilesRefusal(
  workingPath: string,
  names: UnreadableFilesNames = {},
) {
  const checkout = names.checkout ?? 'this Workspace'
  const submodule = await submoduleGitCannotRead(workingPath).catch(() => null)
  if (submodule) {
    return missingFilterSentence(
      submodule.missing,
      `submodule ${submodule.path} of ${names.around ?? checkout}`,
    )
  }
  const [missing] = await missingFilterPrograms(workingPath, 'clean')
  return missing ? missingFilterSentence(missing, checkout) : null
}
