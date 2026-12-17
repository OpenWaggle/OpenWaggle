import { platformPath, platformPathFor } from '../../platform/platform-services'
import { runGit } from './run-git'
import { nulSeparatedEntries, streamGit } from './stream-git'
import { WITHOUT_LFS_DOWNLOADS } from './workspace-handoff-lfs-downloads'
import { withFileSystem } from '../../platform/platform-file-errors'

export const SYMLINK_MODE = '120000'
export const EXECUTABLE_MODE = '100755'
export const PLAIN_MODE = '100644'
const REGULAR_FILE_MODES = new Set([PLAIN_MODE, EXECUTABLE_MODE])
const FILE_AND_LINK_MODES = new Set([...REGULAR_FILE_MODES, SYMLINK_MODE])
/** `:<old mode> <new mode> <old object> <new object> <status>`, one changed path of `diff-tree`. */
const RAW_CHANGE =
  /^:(?<oldMode>\d{6}) (?<newMode>\d{6}) (?<oldObject>[0-9a-f]+) (?<newObject>[0-9a-f]+) (?<status>[A-Z])/u

/** One path that differs between two trees. With renames off: added, deleted, modified, retyped. */
export interface TreeChange {
  readonly path: string
  readonly status: string
  readonly oldMode: string
  readonly newMode: string
  readonly oldObject: string
  readonly newObject: string
}

/** Whether a change is to a `.gitattributes` file, which decides how Git writes the others. */
export function isAttributesFile(change: TreeChange) {
  return platformPathFor('posix').basename(change.path) === '.gitattributes'
}

type ChangeHeader = Omit<TreeChange, 'path'>

function changeHeader(entry: string) {
  const groups = RAW_CHANGE.exec(entry)?.groups
  if (!groups?.oldMode || !groups.newMode || !groups.status) return null
  if (!groups.oldObject || !groups.newObject) return null
  const header: ChangeHeader = {
    oldMode: groups.oldMode,
    newMode: groups.newMode,
    oldObject: groups.oldObject,
    newObject: groups.newObject,
    status: groups.status,
  }
  return header
}

/**
 * The paths that differ between two trees, read with plumbing no `diff.*` setting reaches. `env`
 * is added to Git's environment, as to read a tree from another repository's objects.
 */
export async function treeChanges(
  projectPath: string,
  from: string,
  to: string,
  env?: Readonly<Record<string, string>>,
) {
  const changes: TreeChange[] = []
  let header: ChangeHeader | null = null
  const entries = nulSeparatedEntries((entry) => {
    if (header === null) {
      header = changeHeader(entry)
      return
    }
    changes.push({ path: entry, ...header })
    header = null
  })
  const listed = await streamGit(
    projectPath,
    // With --ignore-submodules given, Git does not read a submodule's settings from .gitmodules.
    [
      ...['diff-tree', '-r', '-z', '--raw', '--no-abbrev', '--no-renames'],
      ...['--ignore-submodules=none', from, to, '--'],
    ],
    (chunk) => entries.push(chunk),
    env ? { env } : {},
  )
  entries.end()
  if (listed.code !== 0) {
    throw new Error(`Listing the changed files failed: ${listed.stderr.trim()}`)
  }
  return changes
}

/** `<mode> blob <object>\t<path>`, one file of `ls-tree`. */
const TREE_FILE = /^(?<mode>\d{6}) blob (?<object>[0-9a-f]+)\t(?<path>[\s\S]+)$/u

/** The regular files of `tree`, each with its mode and its object, by path. */
export function regularFilesOf(projectPath: string, tree: string) {
  return filesOf(projectPath, tree, REGULAR_FILE_MODES)
}

/** The regular files and the symbolic links of `tree`, each with its mode and object, by path. */
export function filesAndLinksOf(projectPath: string, tree: string) {
  return filesOf(projectPath, tree, FILE_AND_LINK_MODES)
}

async function filesOf(projectPath: string, tree: string, modes: ReadonlySet<string>) {
  const files = new Map<string, { readonly mode: string; readonly object: string }>()
  const entries = nulSeparatedEntries((entry) => {
    const groups = TREE_FILE.exec(entry)?.groups
    if (!groups?.mode || !groups.object || !groups.path) return
    if (modes.has(groups.mode)) {
      files.set(groups.path, { mode: groups.mode, object: groups.object })
    }
  })
  const listed = await streamGit(projectPath, ['ls-tree', '-r', '-z', tree], (chunk) =>
    entries.push(chunk),
  )
  entries.end()
  if (listed.code !== 0) {
    throw new Error(`Listing the files of a snapshot failed: ${listed.stderr.trim()}`)
  }
  return files
}

/** `<mode> <object> <stage>\t<path>`, one entry of `ls-files --stage` that is in no conflict. */
const INDEX_ENTRY = /^(?<mode>\d{6}) (?<object>[0-9a-f]+) 0\t(?<path>[\s\S]+)$/u

/** What the checkout's index holds at each path that is in no conflict: its mode and object. */
export async function indexEntries(workingPath: string) {
  const held = new Map<string, { readonly mode: string; readonly object: string }>()
  const entries = nulSeparatedEntries((entry) => {
    const groups = INDEX_ENTRY.exec(entry)?.groups
    if (!groups?.mode || !groups.object || !groups.path) return
    held.set(groups.path, { mode: groups.mode, object: groups.object })
  })
  const listed = await streamGit(workingPath, ['ls-files', '--stage', '-z'], (chunk) =>
    entries.push(chunk),
  )
  entries.end()
  if (listed.code !== 0) {
    throw new Error(`Reading a checkout's index failed: ${listed.stderr.trim()}`)
  }
  return held
}

/** Whether `change` leaves a regular file behind: a file a checkout writes through its filters. */
export function writesRegularFile(change: TreeChange) {
  return change.status !== 'D' && REGULAR_FILE_MODES.has(change.newMode)
}

async function treeGit(
  cwd: string,
  args: string[],
  options: { readonly env: Readonly<Record<string, string>>; readonly input?: string },
) {
  const result = await runGit(cwd, args, options)
  if (result.code === 0) return result.stdout.trim()
  throw new Error(
    `Git ${args[0] ?? ''} failed for a Workspace handoff: ${result.stderr.trim() || 'Git returned an error.'}`,
  )
}

/**
 * Runs `run` with the environment of an index of its own, read from `tree`. `around` is added to
 * that environment, as to read `tree` from another repository's objects.
 */
export async function withIndexOf<Result>(
  cwd: string,
  tree: string,
  run: (env: Readonly<Record<string, string>>) => Promise<Result>,
  around: Readonly<Record<string, string>> = {},
) {
  const scratchRoot = await withFileSystem((fs) =>
    fs.makeTempDirectory({ prefix: 'openwaggle-handoff-tree-' }),
  )
  const env = { ...around, GIT_INDEX_FILE: platformPath().join(scratchRoot, 'index') }
  try {
    await treeGit(cwd, ['read-tree', tree], { env })
    return await run(env)
  } finally {
    await withFileSystem((fs) => fs.remove(scratchRoot, { recursive: true, force: true })).catch(
      () => undefined,
    )
  }
}

function nulList(paths: readonly string[]) {
  return `${paths.join('\0')}\0`
}

/** `tree` without `paths`, written to the repository of `projectPath`. */
export async function treeWithout(projectPath: string, tree: string, paths: readonly string[]) {
  return withIndexOf(projectPath, tree, async (env) => {
    await treeGit(projectPath, ['update-index', '--force-remove', '-z', '--stdin'], {
      env,
      input: nulList(paths),
    })
    return treeGit(projectPath, ['write-tree'], { env })
  })
}

/**
 * Writes `paths` as a checkout of `tree` writes them, over what is there. The paths are ones the
 * handoff has just written or checked, so nothing a person holds is replaced. A file kept with
 * Git LFS is written as its pointer: `checkOutFilesFromTree` gives it its bytes.
 */
export async function checkOutFromTree(
  workingPath: string,
  tree: string,
  paths: readonly string[],
) {
  if (paths.length === 0) return
  await withIndexOf(workingPath, tree, async (env) => {
    const top = await checkoutTop(workingPath)
    await treeGit(top, [...WITHOUT_LFS_DOWNLOADS, 'checkout-index', '--force', '-z', '--stdin'], {
      env,
      input: nulList(paths),
    })
  })
}

/** `tree` with `entries` in place of what it holds at their paths. */
export async function treeWith(
  projectPath: string,
  tree: string,
  entries: readonly { readonly mode: string; readonly object: string; readonly path: string }[],
) {
  return withIndexOf(projectPath, tree, async (env) => {
    await treeGit(projectPath, ['update-index', '-z', '--index-info'], {
      env,
      input: entries.map((entry) => `${entry.mode} ${entry.object}\t${entry.path}\0`).join(''),
    })
    return treeGit(projectPath, ['write-tree'], { env })
  })
}

/** The top folder of the checkout `workingPath` is in. */
export function checkoutTop(workingPath: string) {
  return treeGit(workingPath, ['rev-parse', '--show-toplevel'], { env: {} })
}

/**
 * The object each of `paths` holds on disk in `workingPath`, in order: through the checkout's
 * filters, or its bytes as they are with `raw`. With `write`, the objects are kept. No path may
 * hold a line break.
 */
export async function hashFiles(
  workingPath: string,
  paths: readonly string[],
  how: { readonly raw: boolean; readonly write?: boolean },
) {
  if (paths.length === 0) return []
  const hashed = await treeGit(
    await checkoutTop(workingPath),
    [
      'hash-object',
      ...(how.write ? ['-w'] : []),
      ...(how.raw ? ['--no-filters'] : []),
      '--stdin-paths',
    ],
    { env: {}, input: `${paths.join('\n')}\n` },
  )
  return hashed.split('\n')
}
