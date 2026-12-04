/**
 * Whether a Session is a Chat: it belongs to no project and works in a Chat folder (ADR 0076).
 *
 * The Session's current Workspace binding decides, never a missing project alone, so a Session
 * with no project that is not bound to a Chat folder is not a Chat, and a Chat moved to a project
 * stops being one even though it still owns its folder.
 */
export function isChatSession<
  T extends { readonly projectPath: string | null; readonly chatFolderPath?: string },
>(session: T): session is T & { readonly projectPath: null; readonly chatFolderPath: string } {
  return session.projectPath === null && session.chatFolderPath !== undefined
}

/**
 * The folder a Chat works in, or null for a Session in a project (ADR 0076). The panels that open
 * a folder, Files and the Terminal, and the composer's `@` file search start there.
 */
export function chatFolderOf(
  session:
    | { readonly projectPath: string | null; readonly chatFolderPath?: string }
    | null
    | undefined,
) {
  if (!session || !isChatSession(session)) return null
  return session.chatFolderPath ?? null
}
