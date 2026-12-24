import { EventEmitter } from 'node:events'

/** Electron's pages (`WebContents`), their web profiles and their windows. */
export class FakeSession {
  readonly clearedOrigins: string[] = []
  /** The request filter a guard installed, if any. */
  beforeRequest: unknown = null
  /** The response-header filter a guard installed, if any (the content security policy). */
  headersReceived: unknown = null
  permissionCheck: unknown = null
  permissionRequest: unknown = null
  /** The proxy configuration the session was last given; null for none. */
  proxy: unknown = null
  readonly webRequest = {
    onBeforeRequest: (listener: unknown) => void (this.beforeRequest = listener),
    onHeadersReceived: (listener: unknown) => void (this.headersReceived = listener),
  }
  setProxy(config: unknown) {
    this.proxy = config
    return Promise.resolve()
  }
  setPermissionCheckHandler(handler: unknown) {
    this.permissionCheck = handler
  }
  setPermissionRequestHandler(handler: unknown) {
    this.permissionRequest = handler
  }
  clearStorageData(input: { readonly origin?: string } = {}) {
    if (input.origin) this.clearedOrigins.push(input.origin)
    return Promise.resolve()
  }
}

let nextWebContentsId = 1

export class FakeWebContents extends EventEmitter {
  readonly id = nextWebContentsId++
  readonly sent: { readonly channel: string; readonly args: readonly unknown[] }[] = []
  readonly session = new FakeSession()
  readonly mainFrame = { framesInSubtree: [] }
  destroyed = false
  url = 'openwaggle://app/index.html'
  focused = 0
  windowOpenHandler: unknown = null

  isDestroyed() {
    return this.destroyed
  }
  getURL() {
    return this.url
  }
  send(channel: string, ...args: unknown[]) {
    this.sent.push({ channel, args })
  }
  focus() {
    this.focused += 1
  }
  setWindowOpenHandler(handler: unknown) {
    this.windowOpenHandler = handler
  }
  destroy() {
    this.destroyed = true
    allWebContents.delete(this.id)
    this.emit('destroyed')
  }
}

const allWebContents = new Map<number, FakeWebContents>()

export function webContentsFromId(id: number) {
  return allWebContents.get(id)
}

export function createWebContents() {
  const contents = new FakeWebContents()
  allWebContents.set(contents.id, contents)
  return contents
}

let nextWindowId = 1
const allWindows: FakeBrowserWindow[] = []
let focusedWindowId: number | null = null

/** The constructor options a test reads back: what the page is told and how the window stacks. */
interface FakeWindowOptions {
  readonly x?: number
  readonly y?: number
  readonly width?: number
  readonly height?: number
  readonly show?: boolean
  readonly alwaysOnTop?: boolean
  readonly backgroundColor?: string
  readonly webPreferences?: { readonly additionalArguments?: readonly string[] }
}

export class FakeBrowserWindow extends EventEmitter {
  readonly id = nextWindowId++
  readonly webContents = createWebContents()
  readonly overlayIcons: ({ readonly description: string; readonly empty: boolean } | null)[] = []
  visible: boolean
  minimized = false
  maximized = false
  destroyed = false
  alwaysOnTop: boolean
  backgroundColor: string
  visibleOnAllWorkspaces = false
  loadedUrl: string | null = null
  private bounds: { x: number; y: number; width: number; height: number }

  readonly options: FakeWindowOptions

  constructor(options: FakeWindowOptions = {}) {
    super()
    this.options = options
    this.bounds = {
      x: options.x ?? 0,
      y: options.y ?? 0,
      width: options.width ?? 800,
      height: options.height ?? 600,
    }
    this.visible = options.show ?? true
    this.alwaysOnTop = options.alwaysOnTop ?? false
    this.backgroundColor = options.backgroundColor ?? '#ffffff'
    allWindows.push(this)
  }

  static getAllWindows() {
    return [...allWindows]
  }
  static getFocusedWindow() {
    return allWindows.find((window) => window.id === focusedWindowId) ?? null
  }
  static fromId(id: number) {
    return allWindows.find((window) => window.id === id) ?? null
  }
  static fromWebContents(contents: { readonly id: number }) {
    return allWindows.find((window) => window.webContents.id === contents.id) ?? null
  }

  isDestroyed() {
    return this.destroyed
  }
  isVisible() {
    return this.visible
  }
  /** As Electron: a destroyed window's methods throw. */
  getBounds() {
    if (this.destroyed) throw new TypeError('Object has been destroyed')
    return { ...this.bounds }
  }
  /** The user moved or resized it: Electron emits `move` and `resize` as it changes. */
  setBounds(bounds: { x: number; y: number; width: number; height: number }) {
    this.bounds = { ...bounds }
    this.emit('move')
    this.emit('resize')
  }
  isMinimized() {
    return this.minimized
  }
  isMaximized() {
    return this.maximized
  }
  isFullScreen() {
    return false
  }
  /** As Electron: the bounds it returns to from minimized or maximized. */
  getNormalBounds() {
    if (this.destroyed) throw new TypeError('Object has been destroyed')
    return { ...this.bounds }
  }
  minimize() {
    this.minimized = true
  }
  /** Fills the display's work area, which `getBounds` reports from then on. */
  maximize() {
    this.maximized = true
    this.emit('resize')
  }
  restore() {
    this.minimized = false
  }
  show() {
    this.visible = true
    focusedWindowId = this.id
  }
  showInactive() {
    this.visible = true
  }
  focus() {
    focusedWindowId = this.id
  }
  setAlwaysOnTop(flag: boolean) {
    this.alwaysOnTop = flag
  }
  isAlwaysOnTop() {
    return this.alwaysOnTop
  }
  setBackgroundColor(color: string) {
    this.backgroundColor = color
  }
  setVisibleOnAllWorkspaces(visible: boolean) {
    this.visibleOnAllWorkspaces = visible
  }
  loadURL(url: string) {
    this.loadedUrl = url
    this.webContents.url = url
    return Promise.resolve()
  }
  /** The page loaded: Electron then emits `ready-to-show` once. */
  finishLoading() {
    this.emit('ready-to-show')
  }
  setOverlayIcon(image: { readonly isEmpty: () => boolean } | null, description: string) {
    this.overlayIcons.push(image ? { description, empty: image.isEmpty() } : null)
  }
  /** As Electron: `close` asks its listeners first, and one that prevents it keeps it open. */
  close() {
    let prevented = false
    this.emit('close', {
      preventDefault: () => {
        prevented = true
      },
    })
    if (!prevented) this.destroy()
  }
  destroy() {
    if (this.destroyed) return
    this.destroyed = true
    allWindows.splice(allWindows.indexOf(this), 1)
    if (focusedWindowId === this.id) focusedWindowId = null
    this.webContents.destroy()
  }
}
