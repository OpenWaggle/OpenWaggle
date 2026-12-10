/*
 * What a handoff cannot carry safely it refuses, before it writes anything, with a sentence that
 * names the submodule and says what to do. A handoff carries submodules one level deep, into a
 * target that has no checkout of the submodule or a clean one at the commit its HEAD names.
 */

const SENTENCES = {
  'nested-submodule-changed': (submodule: string, nested: string) =>
    `Submodule ${submodule} has a submodule of its own, ${nested}, with changes or at another commit. A handoff carries submodules one level deep: commit or discard the changes in ${nested} first.`,
  'target-has-edits': (submodule: string) =>
    `Submodule ${submodule} has uncommitted changes of its own in the target Workspace. Commit or discard them there first.`,
  'target-at-another-commit': (submodule: string) =>
    `Submodule ${submodule} is checked out in the target Workspace at a commit that the target's HEAD does not name. Check out the commit HEAD names there first.`,
  'target-folder-in-use': (submodule: string) =>
    `The folder of submodule ${submodule} in the target Workspace holds files that are not a checkout of it. Move them away first.`,
  'target-repository-without-checkout': (submodule: string) =>
    `The target Workspace keeps a repository for submodule ${submodule} without its files. Run "git submodule update" for it there first.`,
  'removed-in-source': (submodule: string) =>
    `Submodule ${submodule} was removed in the source Workspace and is checked out in the target Workspace. Remove it in the target first, or hand off to a new worktree.`,
  'moved-without-checkout': (submodule: string) =>
    `Submodule ${submodule} points at another commit in the source Workspace without being checked out there, so its files cannot be brought to the target Workspace, which has it checked out. Check it out in the source first.`,
  'source-snapshot-gone': (submodule: string) =>
    `Submodule ${submodule} is no longer in the source Workspace as it was when the handoff was captured: its repository there, or its snapshot in it, is gone. Send the handoff again.`,
} as const

export type SubmoduleRefusalReason = keyof typeof SENTENCES

/** A handoff refused because of one submodule; its message is the sentence the person reads. */
export class WorkspaceHandoffSubmoduleRefusal extends Error {
  override readonly name = 'WorkspaceHandoffSubmoduleRefusal'
  readonly submodule: string
  readonly reason: SubmoduleRefusalReason

  constructor(reason: SubmoduleRefusalReason, submodule: string, nested = '') {
    super(SENTENCES[reason](submodule, nested))
    this.submodule = submodule
    this.reason = reason
  }
}
