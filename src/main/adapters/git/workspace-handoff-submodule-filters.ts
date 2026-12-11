import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
  filterOfEach,
  missingFilterPrograms,
  missingFilterSentence,
} from './workspace-handoff-required-filters'
import type { SubmoduleCarry } from './workspace-handoff-submodule-carry'
import { gitWithLfsFilter, ownLfsSettings } from './workspace-handoff-submodule-lfs-settings'
import { namedSubmodule } from './workspace-handoff-submodule-refusal'
import { submoduleGit } from './workspace-handoff-submodule-state'
import {
  regularFilesOf,
  treeChanges,
  withIndexOf,
  writesRegularFile,
} from './workspace-handoff-tree-files'

/*
 * A required filter whose program is not installed (Git LFS without `git-lfs`) stops Git in the
 * middle of a carry, with its own text and after the handoff has written the project. A carry is
 * refused before that, by the sentence the project's own files get, which here names the
 * submodule and the Workspace.
 */

/** The files a checkout from one commit to another writes, read in `repository`. */
async function writtenBetween(repository: string, from: string, to: string) {
  const changes = await treeChanges(repository, from, to)
  return changes.filter(writesRegularFile).map((change) => change.path)
}

/**
 * The files Git writes when it brings the submodule to the handoff's commit: the ones that
 * differ from the commit the target is at, or every file of the commit for a checkout the carry
 * creates. They are read from the source's repository, which has every commit of the handoff.
 */
async function filesCheckedOut(carry: SubmoduleCarry) {
  const { entry, target } = carry
  const before = target?.head ?? null
  if (before === entry.head) return []
  const known =
    before !== null &&
    (await submoduleGit(entry.gitDir, ['cat-file', '-e', `${before}^{commit}`])).code === 0
  return before !== null && known
    ? writtenBetween(entry.gitDir, before, entry.head)
    : [...(await regularFilesOf(entry.gitDir, entry.head)).keys()]
}

/** The filters `paths` are under by the attribute files `commit` holds. */
async function filtersAt(repository: string, commit: string, paths: readonly string[]) {
  if (paths.length === 0) return []
  const filters = await withIndexOf(repository, commit, (env) =>
    filterOfEach(repository, paths, env),
  )
  return [...filters.values()]
}

/** The required filter with no program that a file of this carry goes through, if there is one. */
async function filterThatCannotWrite(carry: SubmoduleCarry, outsideEveryRepository: string) {
  const { entry } = carry
  // As the submodule's repository in the target reads its settings. One the carry is still to
  // create has the settings the person keeps for every repository, and the ones of Git LFS
  // that the source's repository keeps for itself, which the carry copies.
  const missing =
    carry.target === null
      ? await missingFilterPrograms(
          outsideEveryRepository,
          'smudge',
          gitWithLfsFilter(await ownLfsSettings(entry.gitDir)),
        )
      : await missingFilterPrograms(carry.folder, 'smudge', submoduleGit)
  if (missing.length === 0) return null
  const [checkedOut, patched] = await Promise.all([
    filesCheckedOut(carry),
    writtenBetween(entry.gitDir, entry.head, entry.seed.commit),
  ])
  // Each file by the attribute files it is written under.
  const used = new Set([
    ...(await filtersAt(entry.gitDir, entry.head, checkedOut)),
    ...(await filtersAt(entry.gitDir, entry.seed.commit, patched)),
  ])
  return missing.find((candidate) => used.has(candidate.filter)) ?? null
}

/**
 * Refuses, before the apply writes anything, the first carried submodule that has a file under a
 * required filter whose program is missing.
 */
export async function assertSubmoduleFiltersCanWrite(carries: readonly SubmoduleCarry[]) {
  if (carries.length === 0) return
  // An empty folder with no repository in or above it, for Git to read the settings from.
  const scratch = await mkdtemp(path.join(tmpdir(), 'openwaggle-handoff-settings-'))
  try {
    const found = await Promise.all(carries.map((carry) => filterThatCannotWrite(carry, scratch)))
    const index = found.findIndex((missing) => missing !== null)
    const missing = found[index]
    const carry = carries[index]
    if (!missing || !carry) return
    throw new Error(
      missingFilterSentence(missing, namedSubmodule(carry.entry.path, 'target', carry.workspace)),
    )
  } finally {
    await rm(scratch, { recursive: true, force: true }).catch(() => undefined)
  }
}
