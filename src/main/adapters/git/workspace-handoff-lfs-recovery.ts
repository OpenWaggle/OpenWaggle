import { runGit } from './run-git'
import { nulSeparatedEntries, streamGit } from './stream-git'
import { refreshIndexOf, writeLfsFiles } from './workspace-handoff-lfs'
import { regularFilesOf } from './workspace-handoff-tree-files'

/*
 * A handoff has Git write a file kept with LFS as its pointer and then gives the file its bytes
 * (`writeLfsFiles`). An apply or a rollback the app quit in between the two left the pointer on
 * disk. Git reads a pointer file as the file it stands for, so the trees the recovery compares
 * said nothing was left to do: the file stayed a pointer, and where the index knew the file by
 * another size Git showed it as modified.
 *
 * So the recovery takes that second half of the step first. The files it looks at are the ones
 * the handoff writes: a path the handoff's trees do not all hold the same, or one of its edits
 * Git is told not to look at. The pointers it knows are the ones those trees store there.
 */

interface InterruptedLfsStep {
  /** The checkout the handoff wrote into: the project's, or a submodule's. */
  readonly workingPath: string
  /** The trees the handoff moves the checkout between: what it had, and what the handoff brings. */
  readonly trees: readonly string[]
  /** The files the handoff gives an edit Git is told not to look at, which no tree shows. */
  readonly hiddenEdits: readonly string[]
}

/** The files of each of `trees` that the repository has; one it has not was not written from. */
async function filesOfEach(workingPath: string, trees: readonly string[]) {
  const listings = await Promise.all(
    [...new Set(trees)].map(async (tree) => {
      const known = await runGit(workingPath, [
        'rev-parse',
        '--verify',
        '--quiet',
        `${tree}^{tree}`,
      ])
      return known.code === 0 ? regularFilesOf(workingPath, tree) : null
    }),
  )
  return listings.filter((files) => files !== null)
}

const INDEX_ENTRY = /^\d+ (?<object>[0-9a-f]+) 0\t(?<path>.+)$/su

/** What the checkout's index holds at each path that is not in a conflict. */
async function indexedObjects(workingPath: string) {
  const objects = new Map<string, string>()
  const entries = nulSeparatedEntries((entry) => {
    const groups = INDEX_ENTRY.exec(entry)?.groups
    if (groups?.object && groups.path) objects.set(groups.path, groups.object)
  })
  const listed = await streamGit(workingPath, ['ls-files', '--stage', '-z'], (chunk) =>
    entries.push(chunk),
  )
  entries.end()
  if (listed.code !== 0) {
    throw new Error(`Reading a checkout's index failed: ${listed.stderr.trim()}`)
  }
  return objects
}

/**
 * Gives the files an interrupted step of a handoff left as LFS pointers their bytes, from the
 * repository's own `lfs` folder, and has the index read them again. A file is written only when
 * it holds exactly the pointer one of the trees stores at its path ({@link writeLfsFiles}).
 */
export async function finishLfsFilesLeftAsPointers(step: InterruptedLfsStep) {
  const listings = await filesOfEach(step.workingPath, step.trees)
  const hidden = new Set(step.hiddenEdits)
  const names = new Set(listings.flatMap((files) => [...files.keys()]))
  const left = [...names].flatMap((name) => {
    const blobs = new Set(listings.map((files) => files.get(name)?.object))
    // A file every tree holds the same is one no step writes, but for an edit Git does not see.
    if (blobs.size === 1 && !hidden.has(name)) return []
    return [...blobs].flatMap((blob) => (blob === undefined ? [] : [{ path: name, blob }]))
  })
  const given = await writeLfsFiles(step.workingPath, left)
  if (given.length === 0) return
  // Only where the index holds the pointer the file had: reading any other file again there
  // would stage it.
  const indexed = await indexedObjects(step.workingPath)
  await refreshIndexOf(
    step.workingPath,
    given.filter((file) => indexed.get(file.path) === file.blob).map((file) => file.path),
  )
}
