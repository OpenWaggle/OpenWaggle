/**
 * Whether a Session is a Chat: it belongs to no project and works in a Chat folder (ADR 0075).
 *
 * The Session's current Workspace binding decides, never a missing project alone, so a Session
 * with no project that is not bound to a Chat folder is not a Chat, and a Chat moved to a project
 * stops being one even though it still owns its folder.
 */
export function isChatSession(session: {
  readonly projectPath: string | null
  readonly chatFolderPath?: string
}) {
  return session.projectPath === null && session.chatFolderPath !== undefined
}
