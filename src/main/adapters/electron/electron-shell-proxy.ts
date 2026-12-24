import { app, session } from 'electron'
import type { ShellProxyShape } from '../../ports/desktop-shell/shell-proxy'

/** electron-updater's partition (`NET_SESSION_NAME` in its `electronHttpExecutor.js`). */
const UPDATER_PARTITION = 'electron-updater'

/**
 * Electron's ShellProxy (ADR 0064, ADR 0107): the default session and electron-updater's take
 * the rules the network proxy module computes, and the app's `login` event asks it for a proxy's
 * credentials. Electron is read only once a proxy is set.
 */
export const electronShellProxy: ShellProxyShape = {
  async setProxy(rules) {
    const targets = [
      session.defaultSession,
      session.fromPartition(UPDATER_PARTITION, { cache: false }),
    ]
    await Promise.all(targets.map((target) => target.setProxy(rules)))
  },
  answerProxySignIn(answer) {
    app.on('login', (event, _webContents, _details, authInfo, callback) => {
      // A website's sign-in is Chromium's to handle; a proxy's is answered or turned down here.
      if (!authInfo.isProxy) return
      event.preventDefault()
      const signIn = answer(authInfo)
      if (signIn === null) callback()
      else callback(signIn.username, signIn.password)
    })
  },
}
