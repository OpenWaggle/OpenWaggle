import fs from 'node:fs'
import path from 'node:path'
/*
 * What a handoff cannot carry safely it refuses, before it writes anything, with a sentence that
 * names the submodule, the Workspace it is about with its folder, and what to do. A handoff
 * carries submodules one level deep, into a target that has no checkout of the submodule or a
 * clean one at the commit its HEAD names.
 */

export type WorkspaceRole = 'source' | 'target'

/** The folders of the Workspaces a refusal is about; null for one that is not known. */
export interface RefusalWorkspaces {
  readonly source?: string | null
  readonly target?: string | null
  /** The Workspace whose capture found a changed nested submodule, and that submodule's path. */
  /** The file of the submodule a refusal is about, from the submodule's top. */
  readonly file?: string
  /** The filter a refusal is about, by the name its settings and the attribute files give it. */
  readonly filter?: string
  readonly nested?: {
    readonly in: WorkspaceRole
    readonly path: string
    /** The file there that holds an edit Git is told not to look at. */
    readonly file?: string
  }
}

/**
 * The branch a checkout's HEAD names, or null for a detached or unreadable HEAD. A HEAD that is a
 * link to its branch, as core.preferSymlinkRefs writes it, names it by where it leads.
 */
function branchInHeadFile(gitDir: string) {
  const file = path.join(gitDir, 'HEAD')
  const head = fs.lstatSync(file).isSymbolicLink()
    ? `${REF_LINE}${fs.readlinkSync(file)}`
    : fs.readFileSync(file, 'utf8').trim()
  return head.startsWith(BRANCH_REF) ? head.slice(BRANCH_REF.length) : null
}

const REF_LINE = 'ref: '
const BRANCH_REF = `${REF_LINE}refs/heads/`
const GIT_DIR_LINE = 'gitdir: '

/**
 * A Workspace folder as the person knows it. The app shows the project's own checkout as "the
 * current checkout" and a worktree by its branch, and it shortens any path of the open project or
 * of a managed worktree in a sentence to "." for display, so a folder named by its path read
 * "(.)". Its main checkout keeps its repository in `.git`; a worktree's `.git` is a file that
 * points at its own Git folder, whose HEAD names the branch. A folder that cannot be read is named
 * by its last segment.
 */
export function workspaceFolderName(folder: string) {
  try {
    const dotGit = path.join(folder, '.git')
    if (fs.statSync(dotGit).isDirectory()) return 'the current checkout'
    const pointer = fs.readFileSync(dotGit, 'utf8').trim()
    if (pointer.startsWith(GIT_DIR_LINE)) {
      const gitDir = path.resolve(folder, pointer.slice(GIT_DIR_LINE.length))
      const branch = branchInHeadFile(gitDir)
      if (branch) return `the worktree of branch ${branch}`
    }
  } catch {
    // Named by its folder below.
  }
  return `the worktree in folder ${path.basename(folder)}`
}

/** "the source Workspace (the current checkout)": tells two checkouts of one project apart. */
export function namedWorkspace(role: WorkspaceRole, folder: string | null | undefined) {
  return folder ? `the ${role} Workspace (${workspaceFolderName(folder)})` : `the ${role} Workspace`
}

/** "submodule lib of the target Workspace (the worktree of branch ow/work)". */
export function namedSubmodule(
  submodulePath: string,
  role: WorkspaceRole,
  folder: string | null | undefined,
) {
  return `submodule ${submodulePath} of ${namedWorkspace(role, folder)}`
}

function named(role: WorkspaceRole, workspaces: RefusalWorkspaces) {
  return namedWorkspace(role, workspaces[role])
}

const SENTENCES = {
  'nested-submodule-changed': (submodule: string, workspaces: RefusalWorkspaces) => {
    const nested = workspaces.nested?.path ?? ''
    return `Submodule ${submodule} in ${named(workspaces.nested?.in ?? 'source', workspaces)} has a submodule of its own, ${nested}, with changes or at another commit. A handoff carries submodules one level deep: commit or discard the changes in ${nested} there first.`
  },
  'nested-submodule-hidden-edit': (submodule: string, workspaces: RefusalWorkspaces) => {
    const nested = workspaces.nested?.path ?? ''
    const file = workspaces.nested?.file ?? ''
    return `Submodule ${submodule} in ${named(workspaces.nested?.in ?? 'source', workspaces)} has a submodule of its own, ${nested}, where file ${file} has changes that Git is told not to look at (assume-unchanged or skip-worktree). A handoff carries submodules one level deep: commit or discard the changes to ${file} in ${nested} there first.`
  },
  'nested-submodule-folder-in-use': (submodule: string, workspaces: RefusalWorkspaces) => {
    const nested = workspaces.nested?.path ?? ''
    return `Submodule ${submodule} in ${named(workspaces.nested?.in ?? 'source', workspaces)} has a submodule of its own, ${nested}, that is not checked out, and its folder holds files. Git lists none of them, so a handoff would leave them behind: move them away, or check ${nested} out, there first.`
  },
  'target-has-edits': (submodule: string, workspaces: RefusalWorkspaces) =>
    `Submodule ${submodule} has uncommitted changes of its own in ${named('target', workspaces)}. Commit or discard them there first.`,
  'target-has-hidden-edit': (submodule: string, workspaces: RefusalWorkspaces) => {
    const file = workspaces.file ?? ''
    return `Submodule ${submodule} in ${named('target', workspaces)} has changes in file ${file} that Git is told not to look at (assume-unchanged or skip-worktree), and the handoff brings another commit of ${submodule} that changes that file. Commit or discard the changes to ${file} there first.`
  },
  'target-has-own-hidden-edit': (submodule: string, workspaces: RefusalWorkspaces) => {
    const file = workspaces.file ?? ''
    return `Submodule ${submodule} in ${named('target', workspaces)} has changes in file ${file} that Git is told not to look at (assume-unchanged or skip-worktree), and the handoff does not bring them. Commit or discard the changes to ${file} there first.`
  },
  'filter-only-in-source': (submodule: string, workspaces: RefusalWorkspaces) => {
    const filter = workspaces.filter ?? ''
    return `Files of submodule ${submodule} go through the "${filter}" filter, which only the repository of ${submodule} in ${named('source', workspaces)} has set up (filter.${filter}.* in its own configuration), and ${named('target', workspaces)} would write those files without it. Set filter.${filter}.* for your user with "git config --global", then hand off again.`
  },
  'target-at-another-commit': (submodule: string, workspaces: RefusalWorkspaces) =>
    `Submodule ${submodule} is checked out in ${named('target', workspaces)} at a commit that the target's HEAD does not name. Check out the commit HEAD names there first.`,
  'target-folder-in-use': (submodule: string, workspaces: RefusalWorkspaces) =>
    `The folder of submodule ${submodule} in ${named('target', workspaces)} holds files that are not a checkout of it. Move them away first.`,
  'target-repository-without-checkout': (submodule: string, workspaces: RefusalWorkspaces) =>
    `A repository for submodule ${submodule} is kept in ${named('target', workspaces)} without its files. Run "git submodule update" for it there first.`,
  'removed-in-source': (submodule: string, workspaces: RefusalWorkspaces) =>
    `Submodule ${submodule} was removed in ${named('source', workspaces)} and is checked out in ${named('target', workspaces)}. Remove it in the target first, or hand off to a new worktree.`,
  'moved-without-checkout': (submodule: string, workspaces: RefusalWorkspaces) =>
    `Submodule ${submodule} points at another commit in ${named('source', workspaces)} without being checked out there, so its files cannot be brought to ${named('target', workspaces)}, which has it checked out. Check it out in the source first.`,
  'source-snapshot-gone': (submodule: string, workspaces: RefusalWorkspaces) =>
    `Submodule ${submodule} is no longer in ${named('source', workspaces)} as it was when the handoff was captured: its repository there, or its snapshot in it, is gone. Send the handoff again.`,
} as const

export type SubmoduleRefusalReason = keyof typeof SENTENCES

/** A handoff refused because of one submodule; its message is the sentence the person reads. */
export class WorkspaceHandoffSubmoduleRefusal extends Error {
  override readonly name = 'WorkspaceHandoffSubmoduleRefusal'
  readonly submodule: string
  readonly reason: SubmoduleRefusalReason

  constructor(reason: SubmoduleRefusalReason, submodule: string, workspaces: RefusalWorkspaces) {
    super(SENTENCES[reason](submodule, workspaces))
    this.submodule = submodule
    this.reason = reason
  }
}
