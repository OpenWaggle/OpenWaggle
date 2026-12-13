import { isTestFilename } from './ast-helpers.ts'

const MAIN_IPC_PREFIX = 'src/main/ipc/'
const MAIN_SERVICES_GIT_PREFIX = 'src/main/services/git/'
const MAIN_ADAPTERS_GIT_PREFIX = 'src/main/adapters/git/'
const MAIN_GIT_STATUS_CACHE = 'src/main/services/git-status-cache'

/**
 * Git runs in the Session Host from Local Session revision 35 (ADR 0079), which holds the one
 * mutation lock and the Git caches. A desktop handler that loaded them again would hold a second
 * lock that the Host's Git work does not wait for, the race the move fixed. Tests may drive both.
 */
export function gitOutsideHostReason(projectPath: string, resolvedImport: string | null) {
  if (!projectPath.startsWith(MAIN_IPC_PREFIX) || isTestFilename(projectPath)) return null
  return resolvedImport?.startsWith(MAIN_SERVICES_GIT_PREFIX) ||
    resolvedImport?.startsWith(MAIN_ADAPTERS_GIT_PREFIX) ||
    resolvedImport === MAIN_GIT_STATUS_CACHE
    ? 'Git runs in the Session Host (ADR 0079): IPC handlers relay Git channels and must not import services/git, adapters/git or the Git status cache.'
    : null
}
