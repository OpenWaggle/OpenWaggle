/**
 * Functions the perf scripts run in the Electron main process through its inspector
 * (`CdpClient.call`, main-inspector.ts). Each is sent as its own source and called there with its
 * arguments as data, so it uses nothing from this module: only its parameters and the main
 * process's globals. The main bundle is CommonJS, so `process.mainModule.require` loads Electron.
 */

/** Whether this V8 execution context exposes Node's `process` global. */
export function hasNodeProcess() {
  const currentProcess: unknown = Reflect.get(globalThis, 'process')
  return typeof currentProcess === 'object' && currentProcess !== null
}

/** Whether the main bundle has loaded, so the functions below can load Electron through it. */
export function mainModuleLoaded() {
  const currentProcess: unknown = Reflect.get(globalThis, 'process')
  if (typeof currentProcess !== 'object' || currentProcess === null) return false
  const mainModule: unknown = Reflect.get(currentProcess, 'mainModule')
  return (
    typeof mainModule === 'object' &&
    mainModule !== null &&
    typeof Reflect.get(mainModule, 'require') === 'function'
  )
}

/**
 * Defines `__name`, which a runner that compiles with esbuild's keepNames wraps named functions
 * in, so a function sent to the main process still runs when it carries those calls
 * (perf-page.ts does the same for the page).
 */
export function defineMainNameHelper() {
  if (Reflect.get(globalThis, '__name') === undefined) {
    Reflect.set(globalThis, '__name', (target: unknown) => target)
  }
}

/**
 * Wraps every `ipcMain.handle` handler and every renderer `send` of the main process so each
 * invoke records its channel, duration and response size (JSON characters), and each pushed
 * event its channel and payload size. Read with `readIpcLog`, reset with `resetIpcLog`.
 */
export function installIpcLog() {
  if (Reflect.has(globalThis, '__owIpc')) return true
  const mainModule: unknown = Reflect.get(process, 'mainModule')
  const load: unknown =
    typeof mainModule === 'object' && mainModule !== null
      ? Reflect.get(mainModule, 'require')
      : undefined
  if (typeof load !== 'function') throw new Error('The main module has not loaded.')
  const electron: unknown = Reflect.apply(load, mainModule, ['electron'])
  const field = (value: unknown, key: string) => {
    const found: unknown =
      typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined
    return found
  }
  const ipcMain = field(electron, 'ipcMain')
  const webContents = field(electron, 'webContents')
  const handlers = field(ipcMain, '_invokeHandlers')
  const getAllWebContents = field(webContents, 'getAllWebContents')
  if (!(handlers instanceof Map) || typeof getAllWebContents !== 'function') {
    throw new Error('Electron has no ipcMain handlers or webContents.')
  }
  const log: {
    invokes: { channel: unknown; startedAt: number; ms: number; bytes: number }[]
    sends: Record<string, { count: number; bytes: number }>
  } = { invokes: [], sends: {} }
  Reflect.set(globalThis, '__owIpc', log)
  const size = (value: unknown) => {
    try {
      // JSON.stringify returns undefined for undefined and functions, which its type leaves out.
      const text: unknown = JSON.stringify(value)
      return typeof text === 'string' ? text.length : 0
    } catch {
      return -1
    }
  }
  const timed =
    (channel: unknown, handler: unknown) =>
    async (...args: unknown[]) => {
      if (typeof handler !== 'function') throw new Error(`No handler for ${String(channel)}.`)
      const startedAt = performance.now()
      const result: unknown = await Reflect.apply(handler, undefined, args)
      log.invokes.push({
        channel,
        startedAt,
        ms: performance.now() - startedAt,
        bytes: size(result),
      })
      return result
    }
  const counted =
    (contents: object, send: unknown) =>
    (channel: string, ...args: unknown[]) => {
      if (typeof send !== 'function') throw new Error('The web contents cannot send.')
      const entry = (log.sends[channel] ??= { count: 0, bytes: 0 })
      entry.count += 1
      entry.bytes += size(args)
      const sent: unknown = Reflect.apply(send, contents, [channel, ...args])
      return sent
    }
  for (const [channel, handler] of handlers) {
    if (typeof handler === 'function') handlers.set(channel, timed(channel, handler))
  }
  const allContents: unknown = Reflect.apply(getAllWebContents, webContents, [])
  const contentsList: readonly unknown[] = Array.isArray(allContents) ? allContents : []
  for (const contents of contentsList) {
    const send = field(contents, 'send')
    if (typeof contents === 'object' && contents !== null && typeof send === 'function') {
      Reflect.set(contents, 'send', counted(contents, send))
    }
  }
  return true
}

/** The IPC log `installIpcLog` keeps, as JSON (`null` before it is installed). */
export function readIpcLog() {
  return JSON.stringify(Reflect.get(globalThis, '__owIpc') ?? null)
}

/** Empties the IPC log `installIpcLog` keeps, if it is installed. */
export function resetIpcLog() {
  const log: unknown = Reflect.get(globalThis, '__owIpc')
  if (typeof log === 'object' && log !== null) {
    Reflect.set(log, 'invokes', [])
    Reflect.set(log, 'sends', {})
  }
  return true
}
