import { platformPath } from '../../platform/platform-services'
import { withFileSystem } from '../../platform/platform-file-errors'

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
async function branchInHeadFile(gitDir: string) {
  const file = platformPath().join(gitDir, 'HEAD')
  const isLink = (await withFileSystem((fs) => fs.lstat(file))).type === 'SymbolicLink'
  const head = isLink
    ? `${REF_LINE}${await withFileSystem((fs) => fs.readLink(file))}`
    : (await withFileSystem((fs) => fs.readFileString(file, 'utf8'))).trim()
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
export async function workspaceFolderName(folder: string) {
  try {
    const dotGit = platformPath().join(folder, '.git')
    if ((await withFileSystem((fs) => fs.stat(dotGit))).type === 'Directory') {
      return 'the current checkout'
    }
    const pointer = (await withFileSystem((fs) => fs.readFileString(dotGit, 'utf8'))).trim()
    if (pointer.startsWith(GIT_DIR_LINE)) {
      const gitDir = platformPath().resolve(folder, pointer.slice(GIT_DIR_LINE.length))
      const branch = await branchInHeadFile(gitDir)
      if (branch) return `the worktree of branch ${branch}`
    }
  } catch {
    // Named by its folder below.
  }
  return `the worktree in folder ${platformPath().basename(folder)}`
}

/** "the source Workspace (the current checkout)": tells two checkouts of one project apart. */
export async function namedWorkspace(role: WorkspaceRole, folder: string | null | undefined) {
  if (!folder) return `the ${role} Workspace`
  return `the ${role} Workspace (${await workspaceFolderName(folder)})`
}

/** "submodule lib of the target Workspace (the worktree of branch ow/work)". */
export async function namedSubmodule(
  submodulePath: string,
  role: WorkspaceRole,
  folder: string | null | undefined,
) {
  return `submodule ${submodulePath} of ${await namedWorkspace(role, folder)}`
}

/** The source and the target Workspace of a refusal, as its sentence names them. */
interface NamedWorkspaces extends RefusalWorkspaces {
  readonly names: Readonly<Record<WorkspaceRole, string>>
}

const SENTENCES = {
  'nested-submodule-changed': (submodule: string, workspaces: NamedWorkspaces) => {
    const nested = workspaces.nested?.path ?? ''
    return `Submodule ${submodule} in ${workspaces.names[workspaces.nested?.in ?? 'source']} has a submodule of its own, ${nested}, with changes or at another commit. A handoff carries submodules one level deep: commit or discard the changes in ${nested} there first.`
  },
  'nested-submodule-hidden-edit': (submodule: string, workspaces: NamedWorkspaces) => {
    const nested = workspaces.nested?.path ?? ''
    const file = workspaces.nested?.file ?? ''
    return `Submodule ${submodule} in ${workspaces.names[workspaces.nested?.in ?? 'source']} has a submodule of its own, ${nested}, where file ${file} has changes that Git is told not to look at (assume-unchanged or skip-worktree). A handoff carries submodules one level deep: commit or discard the changes to ${file} in ${nested} there first.`
  },
  'nested-submodule-folder-in-use': (submodule: string, workspaces: NamedWorkspaces) => {
    const nested = workspaces.nested?.path ?? ''
    return `Submodule ${submodule} in ${workspaces.names[workspaces.nested?.in ?? 'source']} has a submodule of its own, ${nested}, that is not checked out, and its folder holds files. Git lists none of them, so a handoff would leave them behind: move them away, or check ${nested} out, there first.`
  },
  'target-has-edits': (submodule: string, workspaces: NamedWorkspaces) =>
    `Submodule ${submodule} has uncommitted changes of its own in ${workspaces.names.target}. Commit or discard them there first.`,
  'target-has-hidden-edit': (submodule: string, workspaces: NamedWorkspaces) => {
    const file = workspaces.file ?? ''
    return `Submodule ${submodule} in ${workspaces.names.target} has changes in file ${file} that Git is told not to look at (assume-unchanged or skip-worktree), and the handoff brings another commit of ${submodule} that changes that file. Commit or discard the changes to ${file} there first.`
  },
  'target-has-own-hidden-edit': (submodule: string, workspaces: NamedWorkspaces) => {
    const file = workspaces.file ?? ''
    return `Submodule ${submodule} in ${workspaces.names.target} has changes in file ${file} that Git is told not to look at (assume-unchanged or skip-worktree), and the handoff does not bring them. Commit or discard the changes to ${file} there first.`
  },
  'filter-only-in-source': (submodule: string, workspaces: NamedWorkspaces) => {
    const filter = workspaces.filter ?? ''
    return `Files of submodule ${submodule} go through the "${filter}" filter, which only the repository of ${submodule} in ${workspaces.names.source} has set up (filter.${filter}.* in its own configuration), and ${workspaces.names.target} would write those files without it. Set filter.${filter}.* for your user with "git config --global", then hand off again.`
  },
  'target-at-another-commit': (submodule: string, workspaces: NamedWorkspaces) =>
    `Submodule ${submodule} is checked out in ${workspaces.names.target} at a commit that the target's HEAD does not name. Check out the commit HEAD names there first.`,
  'target-folder-in-use': (submodule: string, workspaces: NamedWorkspaces) =>
    `The folder of submodule ${submodule} in ${workspaces.names.target} holds files that are not a checkout of it. Move them away first.`,
  'target-repository-without-checkout': (submodule: string, workspaces: NamedWorkspaces) =>
    `A repository for submodule ${submodule} is kept in ${workspaces.names.target} without its files. Run "git submodule update" for it there first.`,
  'removed-in-source': (submodule: string, workspaces: NamedWorkspaces) =>
    `Submodule ${submodule} was removed in ${workspaces.names.source} and is checked out in ${workspaces.names.target}. Remove it in the target first, or hand off to a new worktree.`,
  'moved-without-checkout': (submodule: string, workspaces: NamedWorkspaces) =>
    `Submodule ${submodule} points at another commit in ${workspaces.names.source} without being checked out there, so its files cannot be brought to ${workspaces.names.target}, which has it checked out. Check it out in the source first.`,
  'source-snapshot-gone': (submodule: string, workspaces: NamedWorkspaces) =>
    `Submodule ${submodule} is no longer in ${workspaces.names.source} as it was when the handoff was captured: its repository there, or its snapshot in it, is gone. Send the handoff again.`,
} as const

export type SubmoduleRefusalReason = keyof typeof SENTENCES

/** A handoff refused because of one submodule; its message is the sentence the person reads. */
export class WorkspaceHandoffSubmoduleRefusal extends Error {
  override readonly name = 'WorkspaceHandoffSubmoduleRefusal'
  readonly submodule: string
  readonly reason: SubmoduleRefusalReason

  /** Made by `submoduleRefusal`, which reads the Workspaces' names for `sentence`. */
  constructor(reason: SubmoduleRefusalReason, submodule: string, sentence: string) {
    super(sentence)
    this.submodule = submodule
    this.reason = reason
  }
}

/** The refusal of `reason` for `submodule`, its sentence naming the Workspaces it is about. */
export async function submoduleRefusal(
  reason: SubmoduleRefusalReason,
  submodule: string,
  workspaces: RefusalWorkspaces,
) {
  const [source, target] = await Promise.all([
    namedWorkspace('source', workspaces.source),
    namedWorkspace('target', workspaces.target),
  ])
  const sentence = SENTENCES[reason](submodule, { ...workspaces, names: { source, target } })
  return new WorkspaceHandoffSubmoduleRefusal(reason, submodule, sentence)
}
