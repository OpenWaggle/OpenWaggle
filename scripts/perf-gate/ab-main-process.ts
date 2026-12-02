/**
 * Functions ab-launch.ts runs in the Electron main process through its inspector
 * (`CdpClient.call`, perf/lib/main-inspector.ts). Each is sent as its own source and called there
 * with its arguments as data, so it uses nothing from this module: only its parameters and the
 * main process's globals.
 */

/**
 * Wraps every `ipcMain.handle` handler, the ones registered already and later ones, so each invoke
 * records its channel and wall-clock start. Installed over the inspector as early as it answers,
 * which is before the window loads its page. Returns how many handlers were registered then.
 */
export function installIpcRecorder() {
  const installed: unknown = Reflect.get(globalThis, '__owPerfGateIpc')
  if (typeof installed === 'object' && installed !== null) {
    const handlersAtInstall: unknown = Reflect.get(installed, 'handlersAtInstall')
    return handlersAtInstall
  }
  const mainModule: unknown = Reflect.get(process, 'mainModule')
  const load: unknown =
    typeof mainModule === 'object' && mainModule !== null
      ? Reflect.get(mainModule, 'require')
      : undefined
  if (typeof load !== 'function') throw new Error('The main module has not loaded.')
  const electron: unknown = Reflect.apply(load, mainModule, ['electron'])
  const ipcMain: unknown =
    typeof electron === 'object' && electron !== null ? Reflect.get(electron, 'ipcMain') : undefined
  if (typeof ipcMain !== 'object' || ipcMain === null) throw new Error('Electron has no ipcMain.')
  const handlers: unknown = Reflect.get(ipcMain, '_invokeHandlers')
  const handle: unknown = Reflect.get(ipcMain, 'handle')
  if (!(handlers instanceof Map) || typeof handle !== 'function') {
    throw new Error('ipcMain has no invoke handlers.')
  }
  const log: { invokes: { channel: unknown; at: number }[]; handlersAtInstall: number } = {
    invokes: [],
    handlersAtInstall: handlers.size,
  }
  Reflect.set(globalThis, '__owPerfGateIpc', log)
  const wrap =
    (channel: unknown, handler: unknown) =>
    (...args: unknown[]) => {
      log.invokes.push({ channel, at: Date.now() })
      if (typeof handler !== 'function') throw new Error(`No handler for ${String(channel)}.`)
      const result: unknown = Reflect.apply(handler, undefined, args)
      return result
    }
  for (const [channel, handler] of handlers) handlers.set(channel, wrap(channel, handler))
  Reflect.set(ipcMain, 'handle', (channel: unknown, handler: unknown) => {
    const registered: unknown = Reflect.apply(handle, ipcMain, [channel, wrap(channel, handler)])
    return registered
  })
  return log.handlersAtInstall
}

/** Whether the main process has any web contents yet, so a page may have loaded before the recorder. */
export function pageExists() {
  const mainModule: unknown = Reflect.get(process, 'mainModule')
  const load: unknown =
    typeof mainModule === 'object' && mainModule !== null
      ? Reflect.get(mainModule, 'require')
      : undefined
  if (typeof load !== 'function') throw new Error('The main module has not loaded.')
  const electron: unknown = Reflect.apply(load, mainModule, ['electron'])
  const webContents: unknown =
    typeof electron === 'object' && electron !== null
      ? Reflect.get(electron, 'webContents')
      : undefined
  const getAllWebContents: unknown =
    typeof webContents === 'object' && webContents !== null
      ? Reflect.get(webContents, 'getAllWebContents')
      : undefined
  if (typeof getAllWebContents !== 'function') throw new Error('Electron has no webContents.')
  const all: unknown = Reflect.apply(getAllWebContents, webContents, [])
  return Array.isArray(all) && all.length > 0
}

/** The invokes `installIpcRecorder` recorded, as JSON. */
export function readRecordedInvokes() {
  const log: unknown = Reflect.get(globalThis, '__owPerfGateIpc')
  const invokes: unknown =
    typeof log === 'object' && log !== null ? Reflect.get(log, 'invokes') : []
  return JSON.stringify(invokes ?? [])
}
