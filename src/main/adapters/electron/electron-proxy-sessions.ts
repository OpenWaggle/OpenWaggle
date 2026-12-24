import { app, session } from 'electron'
import type { ElectronSessions } from './electron-session-proxy'

/**
 * The desktop app's Electron `app` and `session`, handed to the network proxy module for its
 * Electron side (ADR 0107), which imports nothing of Electron's. Read only once a proxy is set.
 */
export const electronProxySessions: ElectronSessions = {
  get app() {
    return app
  },
  get session() {
    return session
  },
}
