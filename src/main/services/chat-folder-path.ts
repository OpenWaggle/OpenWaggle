import { homedir } from 'node:os'
import path from 'node:path'

/** The folder every Chat folder is created in, beside the managed worktrees (ADR 0076). */
export function chatFoldersRoot() {
  return path.join(homedir(), '.openwaggle', 'chats')
}
