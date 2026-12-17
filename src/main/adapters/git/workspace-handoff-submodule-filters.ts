import {
  filterOfEach,
  type FilterSettings,
  filterSettings,
  missingFilterPrograms,
  missingFilterSentence,
} from './workspace-handoff-required-filters'
import type { SubmoduleCarry } from './workspace-handoff-submodule-carry'
import { gitWithLfsFilter, ownLfsSettings } from './workspace-handoff-submodule-lfs-settings'
import { namedSubmodule, submoduleRefusal } from './workspace-handoff-submodule-refusal'
import { withSourceObjects } from './workspace-handoff-submodule-objects'
import { submoduleGit } from './workspace-handoff-submodule-state'
import {
  regularFilesOf,
  treeChanges,
  withIndexOf,
  writesRegularFile,
} from './workspace-handoff-tree-files'
import { withFileSystem } from '../../platform/platform-file-errors'

/*
 * A required filter whose program is not installed (Git LFS without `git-lfs`) stops Git in the
 * middle of a carry, with its own text and after the handoff has written the project. A carry is
 * refused before that, by the sentence the project's own files get, which here names the
 * submodule and the Workspace.
 *
 * A filter that only the source's repository of the submodule has set up, in its own config
 * file, is refused there too. The target's repository does not have it, so Git would write the
 * files under it as it stores them, and say nothing.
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

/**
 * The filters `paths` are under by the attribute files `commit` holds, as the repository at
 * `repository` reads them: with its own `info/attributes`. `env` lets it read a commit it does
 * not have yet.
 */
async function filtersAt(
  repository: string,
  commit: string,
  paths: readonly string[],
  env?: Readonly<Record<string, string>>,
) {
  if (paths.length === 0) return []
  const filters = await withIndexOf(
    repository,
    commit,
    (indexEnv) => filterOfEach(repository, paths, indexEnv),
    env,
  )
  return [...filters.values()]
}

/** The files this carry writes: the ones a checkout of its commit writes, and its patches'. */
async function filesWritten(carry: SubmoduleCarry) {
  const { entry } = carry
  const [checkedOut, patched] = await Promise.all([
    filesCheckedOut(carry),
    writtenBetween(entry.gitDir, entry.head, entry.seed.commit),
  ])
  return { checkedOut, patched }
}

/**
 * The filters the files this carry writes go through, each by the attribute files it is written
 * under, as the source's repository of the submodule reads them and as the target's does. The
 * two differ by the `info/attributes` each keeps for itself. A repository the carry is still to
 * create has none.
 */
async function filtersUsed(carry: SubmoduleCarry) {
  const { entry } = carry
  const written = await filesWritten(carry)
  const read = async (repository: string, env?: Readonly<Record<string, string>>) => [
    ...(await filtersAt(repository, entry.head, written.checkedOut, env)),
    ...(await filtersAt(repository, entry.seed.commit, written.patched, env)),
  ]
  const fromTheSource = await withSourceObjects(carry)
  const [inSource, inTarget] = await Promise.all([
    read(entry.gitDir),
    carry.target === null || fromTheSource === null ? [] : read(carry.folder, fromTheSource),
  ])
  return { inSource: new Set(inSource), inTarget: new Set([...inSource, ...inTarget]) }
}

/** Whether the settings name something for Git to run on a file. */
function runs(settings: FilterSettings | undefined) {
  return [settings?.clean, settings?.smudge, settings?.process].some(
    (command) => command !== undefined && command.trim() !== '',
  )
}

/**
 * Why a file of this carry cannot be written as the source has it, or null: a required filter
 * with no program, or a filter the source's repository of the submodule has set up for itself
 * alone. Without that filter the target would write the files as Git stores them, and an edited
 * one would then not read as the source's.
 */
async function filterRefusal(
  carry: SubmoduleCarry,
  where: { readonly source: string | null; readonly outsideEveryRepository: string },
) {
  const { entry } = carry
  // As the submodule's repository in the target reads its settings. One the carry is still to
  // create has the settings the person keeps for every repository, and the ones of Git LFS
  // that the source's repository keeps for itself, which the carry copies.
  const created = carry.target === null
  const git = created ? gitWithLfsFilter(await ownLfsSettings(entry.gitDir)) : submoduleGit
  const folder = created ? where.outsideEveryRepository : carry.folder
  const [missing, inTarget, inSource] = await Promise.all([
    missingFilterPrograms(folder, 'smudge', git),
    filterSettings(folder, git),
    filterSettings(entry.gitDir, submoduleGit),
  ])
  const onlyInSource = [...inSource]
    .filter(([name, settings]) => runs(settings) && !runs(inTarget.get(name)))
    .map(([name]) => name)
  if (missing.length === 0 && onlyInSource.length === 0) return null
  const used = await filtersUsed(carry)
  // What Git would run in the target, and so stop at.
  const withoutProgram = missing.find((candidate) => used.inTarget.has(candidate.filter))
  if (withoutProgram) {
    const submodule = await namedSubmodule(entry.path, 'target', carry.workspace)
    return new Error(missingFilterSentence(withoutProgram, submodule))
  }
  // What the source ran on the files it has, and the target would not.
  const filter = onlyInSource.find((name) => used.inSource.has(name))
  if (filter === undefined) return null
  return submoduleRefusal('filter-only-in-source', entry.path, {
    source: where.source,
    target: carry.workspace,
    filter,
  })
}

/**
 * Refuses, before the apply writes anything, the first carried submodule that has a file under a
 * required filter whose program is missing, or under a filter only the source's repository of
 * it has set up. `source` is the folder of the source Workspace, for the sentence.
 */
export async function assertSubmoduleFiltersCanWrite(
  carries: readonly SubmoduleCarry[],
  source: string | null,
) {
  if (carries.length === 0) return
  // An empty folder with no repository in or above it, for Git to read the settings from.
  const scratch = await withFileSystem((fs) =>
    fs.makeTempDirectory({ prefix: 'openwaggle-handoff-settings-' }),
  )
  try {
    const where = { source, outsideEveryRepository: scratch }
    const refusals = await Promise.all(carries.map((carry) => filterRefusal(carry, where)))
    const refusal = refusals.find((found) => found !== null)
    if (refusal) throw refusal
  } finally {
    await withFileSystem((fs) => fs.remove(scratch, { recursive: true, force: true })).catch(
      () => undefined,
    )
  }
}
