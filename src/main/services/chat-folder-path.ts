import { platformPath } from '../platform/platform-services'
import { homeDirectory } from '../adapters/platform/platform-info'

/** The folder every Chat folder is created in, beside the managed worktrees (ADR 0076). */
export function chatFoldersRoot() {
  const path = platformPath()
  return path.join(homeDirectory(), '.openwaggle', 'chats')
}
