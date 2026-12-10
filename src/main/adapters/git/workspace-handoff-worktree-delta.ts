import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { runGit } from './run-git'
import { nulSeparatedEntries, streamGit } from './stream-git'
import { applyTreeDelta } from './workspace-handoff-git'

const ATTRIBUTES_FILE = '.gitattributes'
const REGULAR_FILE_MODES = new Set(['100644', '100755'])
/** `:<old mode> <new mode> <old object> <new object> <status>`, one changed path of `diff-tree`. */
const RAW_CHANGE = /^:(?<oldMode>\d{6}) (?<newMode>\d{6}) [0-9a-f]+ [0-9a-f]+ (?<status>[A-Z])/u

/** One path that differs between two trees. With renames off: added, deleted, modified, retyped. */
export interface TreeChange {
  readonly path: string
  readonly status: string
  readonly oldMode: string
  readonly newMode: string
}

/** The paths that differ between two trees, read with plumbing no `diff.*` setting reaches. */
export async function treeChanges(projectPath: string, from: string, to: string) {
  const changes: TreeChange[] = []
  let header: { oldMode: string; newMode: string; status: string } | null = null
  const entries = nulSeparatedEntries((entry) => {
    if (header === null) {
      const groups = RAW_CHANGE.exec(entry)?.groups
      if (groups?.oldMode && groups.newMode && groups.status) {
        header = { oldMode: groups.oldMode, newMode: groups.newMode, status: groups.status }
      }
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
      ...['--ignore-submodules=none', from, to],
    ],
    (chunk) => entries.push(chunk),
  )
  entries.end()
  if (listed.code !== 0) {
    throw new Error(`Listing the changed files failed: ${listed.stderr.trim()}`)
  }
  return changes
}

function isAttributesFile(change: TreeChange) {
  return path.posix.basename(change.path) === ATTRIBUTES_FILE
}

async function filesGit(
  cwd: string,
  args: string[],
  options: { readonly env: Readonly<Record<string, string>>; readonly input?: string },
) {
  const result = await runGit(cwd, args, options)
  if (result.code === 0) return result.stdout.trim()
  throw new Error(
    `Writing the files under their new attributes failed: ${result.stderr.trim() || 'Git returned an error.'}`,
  )
}

/**
 * Writes `paths` as a checkout of `tree` writes them, over what is there. The paths are ones a
 * patch has just written, so nothing a person holds is replaced.
 */
async function checkOutFromTree(workingPath: string, tree: string, paths: readonly string[]) {
  if (paths.length === 0) return
  const scratchRoot = await mkdtemp(path.join(tmpdir(), 'openwaggle-handoff-files-'))
  const env = { GIT_INDEX_FILE: path.join(scratchRoot, 'index') }
  try {
    const top = await filesGit(workingPath, ['rev-parse', '--show-toplevel'], { env })
    await filesGit(workingPath, ['read-tree', tree], { env })
    await filesGit(top, ['checkout-index', '--force', '-z', '--stdin'], {
      env,
      input: `${paths.join('\0')}\0`,
    })
  } finally {
    await rm(scratchRoot, { recursive: true, force: true }).catch(() => undefined)
  }
}

/**
 * Brings a checkout's files from tree `from` to tree `to`.
 *
 * `git apply` reads each file it changes, and writes it, under the attributes the checkout had
 * when the patch started. That is right for reading: the files were written under them. It is
 * wrong for writing when the same patch changes a `.gitattributes`: a new file missed its filter,
 * its line endings or its encoding, and an edited one kept the form of a rule that is gone. So
 * when a `.gitattributes` is among the changes, every file the patch wrote is written again as a
 * checkout of `to` writes it, with the attributes that are there now.
 */
export async function applyWorktreeDelta(input: {
  readonly projectPath: string
  readonly workingPath: string
  readonly from: string
  readonly to: string
  readonly operation: string
}) {
  const changes = await treeChanges(input.projectPath, input.from, input.to)
  if (changes.length === 0) return
  await applyTreeDelta({ ...input, cached: false })
  if (!changes.some(isAttributesFile)) return
  await checkOutFromTree(
    input.workingPath,
    input.to,
    changes
      .filter((change) => change.status !== 'D' && REGULAR_FILE_MODES.has(change.newMode))
      .map((change) => change.path),
  )
}
