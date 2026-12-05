/**
 * The kinds of Workspace resource: a project's own checkout, a managed worktree of it, and a Chat
 * folder, which belongs to no project (ADR 0076).
 */
export const WORKSPACE_RESOURCE_KINDS = ['local', 'managed-worktree', 'chat-folder'] as const

export type WorkspaceResourceKind = (typeof WORKSPACE_RESOURCE_KINDS)[number]

/** The kinds that belong to a project. */
export type ProjectWorkspaceResourceKind = Exclude<WorkspaceResourceKind, 'chat-folder'>
