import { appPaths } from '../../desktop-shell/app-paths'
import { platformPath } from '../../platform/platform-services'

const TERMINAL_LOGS_DIR_NAME = 'terminal-logs'

export function terminalHistoryDirectory() {
  return platformPath().join(appPaths.userData(), TERMINAL_LOGS_DIR_NAME)
}
