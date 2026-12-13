import { appLifecycle } from '../../desktop-shell/app-lifecycle'
import type { TerminalEventSinkShape } from '../../ports/terminal-event-sink'
import {
  makeNodePtyTerminalService,
  type NodePtyTerminalServiceOptions,
} from './node-pty-terminal-service-core'
import { terminalHistoryDirectory } from './terminal-history-directory'

const FALLBACK_APP_VERSION = '0.0.0'

function getAppVersion() {
  try {
    const version = appLifecycle.version()
    return version.length > 0 ? version : FALLBACK_APP_VERSION
  } catch {
    return FALLBACK_APP_VERSION
  }
}

/**
 * The Session Host's PTY service, with its history in the app's terminal history directory. The
 * Host loads this module on the first call that needs a terminal (ADR 0079).
 */
export function createHostTerminalService(
  sink: TerminalEventSinkShape,
  options: Pick<
    NodePtyTerminalServiceOptions,
    'initialActivityRevision' | 'onRecordChanged' | 'onRootsChanged'
  >,
) {
  return makeNodePtyTerminalService(sink, {
    logsDir: terminalHistoryDirectory(),
    // Electron always supplies getVersion in production. The defensive fallback keeps the
    // service usable in Node-only test harnesses and degraded startup environments.
    appVersion: getAppVersion(),
    ...options,
  })
}
