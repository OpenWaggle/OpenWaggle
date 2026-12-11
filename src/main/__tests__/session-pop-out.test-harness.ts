import { SessionId } from '@shared/types/brand'
import { fromPartial } from '@total-typescript/shoehorn'
import type { SessionDraftHandover } from '@shared/types/session-pop-out'
import * as Effect from 'effect/Effect'
import { beforeEach, type Mock, vi } from 'vitest'
import type {
  DesktopWindow,
  PopOutWindowRequest,
  WindowBounds,
} from '../ports/desktop-shell/desktop-windows'
import type { SessionPopOutController } from '../session-pop-out'
import type { SessionPopOutDependencies } from '../session-pop-out-window'
import { fakeDesktopWindow } from './desktop-window.test-harness'

/**
 * The Session pop-out's controller behind its IPC handler, over fake windows: the main window is
 * registered, and every pop-out the controller opens is a fake whose close button a hold can
 * refuse. A pop-out's page answers the controller's request for its drafts with
 * `harness.popOutDrafts`, unless `harness.pageAnswers` is off (a page that hangs).
 */

interface ShellMocks {
  readonly openPopOutWindow: Mock<(request: PopOutWindowRequest) => DesktopWindow>
  readonly close: Mock<(window: DesktopWindow) => void>
  readonly destroy: Mock<(window: DesktopWindow) => void>
  readonly holdClose: Mock<(window: DesktopWindow, hold: () => 'hold' | 'close') => () => void>
  readonly focus: Mock<(window: DesktopWindow) => void>
  readonly guardEmbeddedFrames: Mock<(surface: unknown) => void>
  readonly handlers: Map<string, (...args: unknown[]) => Effect.Effect<unknown, unknown>>
  readonly beforeQuit: (() => void)[]
  readonly beforeQuitForUpdate: (() => void)[]
}

const shell: ShellMocks = vi.hoisted(() => ({
  openPopOutWindow: vi.fn<(request: PopOutWindowRequest) => DesktopWindow>(),
  close: vi.fn<(window: DesktopWindow) => void>(),
  destroy: vi.fn<(window: DesktopWindow) => void>(),
  holdClose: vi.fn<(window: DesktopWindow, hold: () => 'hold' | 'close') => () => void>(),
  focus: vi.fn<(window: DesktopWindow) => void>(),
  guardEmbeddedFrames: vi.fn<(surface: unknown) => void>(),
  handlers: new Map<string, (...args: unknown[]) => Effect.Effect<unknown, unknown>>(),
  beforeQuit: [],
  beforeQuitForUpdate: [],
}))
vi.mock('electron', () => ({}))
const loggerMock = vi.hoisted(() => ({
  info: vi.fn<(message: string, details?: object) => void>(),
  warn: vi.fn<(message: string, details?: object) => void>(),
}))
vi.mock('../logger', () => ({ createLogger: () => loggerMock }))
/** What the main-process modules log, to check a close that should fail nothing logs nothing. */
export const logged = loggerMock
vi.mock('../desktop-shell/desktop-windows', () => ({
  desktopWindows: {
    openPopOutWindow: shell.openPopOutWindow,
    close: shell.close,
    destroy: shell.destroy,
    holdClose: shell.holdClose,
    focus: shell.focus,
  },
}))
vi.mock('../desktop-shell/app-lifecycle', () => ({
  appLifecycle: {
    onBeforeQuit: (listener: () => void) => {
      shell.beforeQuit.push(listener)
      return () => undefined
    },
    onBeforeQuitForUpdate: (listener: () => void) => {
      shell.beforeQuitForUpdate.push(listener)
      return () => undefined
    },
  },
}))
vi.mock('../desktop-shell/web-security', () => ({
  webSecurity: { guardEmbeddedFrames: shell.guardEmbeddedFrames },
}))
vi.mock('../ipc/typed-ipc', () => ({
  typedHandle: (channel: string, handler: (...args: unknown[]) => Effect.Effect<unknown>) =>
    shell.handlers.set(channel, handler),
}))

export const SESSION = SessionId('session-1')
export const OTHER_SESSION = SessionId('session-2')

export const NO_DRAFTS: SessionDraftHandover = { drafts: [], editedPending: false, previews: [] }

type FakeWindow = ReturnType<typeof fakeDesktopWindow>

interface SessionPopOutHarness {
  readonly shell: ShellMocks
  fakes: FakeWindow[]
  main: FakeWindow
  dependencies: SessionPopOutDependencies & {
    readonly revealMainWindow: Mock<() => void>
    readonly parkFollowUpEditHolds: Mock<(from: number) => void>
    readonly releaseParkedFollowUpEditHolds: Mock<(sessionId: string) => void>
    readonly handOverParkedFollowUpEditHolds: Mock<
      (
        to: number,
        sessionId: string,
        adoptHoldId: string | undefined,
        samePage: () => boolean,
      ) => void
    >
    readonly placement: {
      readonly openingBounds: Mock<() => WindowBounds>
      readonly track: Mock<(window: DesktopWindow) => () => void>
    }
  }
  /** What a pop-out's page gives when the controller asks for its drafts as it closes. */
  popOutDrafts: SessionDraftHandover
  pageAnswers: boolean
  /** The request for the final drafts throws, as a send to a disposed frame does. */
  frameGone: boolean
  /** The controller itself, for the main process's own callers (`session-pop-out-access.ts`). */
  controller: SessionPopOutController
  /** Page loads of every window so far: a page check is true until this changes. */
  pageLoads: number
}

/** A page check that holds until a window loads another page (`harness.pageLoads`). */
function testPageCheck() {
  return vi.fn((_surfaceId: number) => {
    const loads = harness.pageLoads
    return () => harness.pageLoads === loads
  })
}

function handOverMock() {
  return vi.fn<
    (
      to: number,
      sessionId: string,
      adoptHoldId: string | undefined,
      samePage: () => boolean,
    ) => void
  >()
}

/** Every pop-out opens at the default place; none writes a file. */
function testPlacement() {
  return {
    openingBounds: vi.fn<() => WindowBounds>(() => ({ x: 0, y: 0, width: 420, height: 600 })),
    track: vi.fn<(window: DesktopWindow) => () => void>(() => () => undefined),
  }
}

export const harness: SessionPopOutHarness = {
  shell,
  fakes: [],
  main: fakeDesktopWindow(),
  dependencies: {
    revealMainWindow: vi.fn<() => void>(),
    appIconPath: '',
    openLink: vi.fn(),
    parkFollowUpEditHolds: vi.fn<(from: number) => void>(),
    releaseParkedFollowUpEditHolds: vi.fn<(sessionId: string) => void>(),
    handOverParkedFollowUpEditHolds: handOverMock(),
    windowPageCheck: testPageCheck(),
    placement: testPlacement(),
  },
  pageLoads: 0,
  popOutDrafts: NO_DRAFTS,
  pageAnswers: true,
  frameGone: false,
  controller: fromPartial<SessionPopOutController>({}),
}

export function invoke(channel: string, ...args: unknown[]) {
  const handler = shell.handlers.get(channel)
  if (!handler) throw new Error(`No handler for ${channel}.`)
  return Effect.runPromise(handler(...args))
}

function fakeOf(window: DesktopWindow) {
  const found = harness.fakes.find((fake) => fake.window === window)
  if (!found) throw new Error(`No fake window ${String(window.id)}.`)
  return found
}

export const asSender = (fake: FakeWindow) => ({ sender: fake.webContents })
export const popOutFakes = () => harness.fakes.filter((fake) => fake !== harness.main)
export const fromMain = () => asSender(harness.main)
export const channelsSentTo = (fake: FakeWindow) =>
  fake.sent.map(([channel, payload]) => [channel, payload])

/** What waits for the main window, as it reads it, before it names any as filed. */
export async function readReturned() {
  const waiting = await invoke('session-pop-out:take-returned-drafts', fromMain(), { filed: [] })
  const list: unknown[] = Array.isArray(waiting) ? waiting : []
  return list
}

/**
 * The main window takes what waits and files all of it: it reads, then names what it read, so
 * the main process lets it go. Answers what it read, without each return's id.
 */
export async function takeReturned() {
  const list = await readReturned()
  const filed = list.map((each) => ({
    sessionId: Reflect.get(Object(each), 'sessionId'),
    returnId: Reflect.get(Object(each), 'returnId'),
  }))
  await invoke('session-pop-out:take-returned-drafts', fromMain(), { filed })
  return list.map((each) =>
    Object.fromEntries(Object.entries(Object(each)).filter(([key]) => key !== 'returnId')),
  )
}

/** The app starts to quit, as `before-quit` reports it. */
export function startQuitting() {
  for (const listener of shell.beforeQuit) listener()
}

/** An update's installer quits the app: Electron closes every window before `before-quit`. */
export function startUpdateQuit() {
  for (const listener of shell.beforeQuitForUpdate) listener()
}

export async function popOut(sessionId = SESSION, drafts?: SessionDraftHandover) {
  await invoke('session-pop-out:open', fromMain(), {
    sessionId,
    ...(drafts === undefined ? {} : { drafts }),
  })
  const window = popOutFakes().at(-1)
  if (!window) throw new Error('No pop-out opened.')
  return window
}

/** A pop-out's page: it gives its drafts, final, when the controller asks as it closes. */
function popOutPage() {
  const fake = fakeDesktopWindow({
    onSend: ([channel, request]) => {
      if (channel === 'session-pop-out:drafts-requested' && harness.frameGone) {
        throw new Error('Render frame was disposed before WebFrameMain could be accessed')
      }
      if (channel !== 'session-pop-out:drafts-requested' || !harness.pageAnswers) return
      queueMicrotask(() => {
        void invoke('session-pop-out:sync-drafts', asSender(fake), {
          sessionId: Reflect.get(Object(request), 'sessionId'),
          handover: harness.popOutDrafts,
          final: true,
        })
      })
    },
  })
  return fake
}

beforeEach(async () => {
  vi.resetModules()
  logged.info.mockReset()
  logged.warn.mockReset()
  shell.handlers.clear()
  shell.beforeQuit.length = 0
  shell.beforeQuitForUpdate.length = 0
  shell.focus.mockReset()
  shell.guardEmbeddedFrames.mockReset()
  harness.fakes = []
  harness.popOutDrafts = NO_DRAFTS
  harness.pageAnswers = true
  harness.frameGone = false
  shell.openPopOutWindow.mockReset().mockImplementation(() => {
    const window = popOutPage()
    harness.fakes.push(window)
    return window.window
  })
  shell.close.mockReset().mockImplementation((window) => void fakeOf(window).requestClose())
  shell.destroy.mockReset().mockImplementation((window) => fakeOf(window).close())
  shell.holdClose.mockReset().mockImplementation((window, hold) => fakeOf(window).holdClose(hold))
  harness.main = fakeDesktopWindow()
  harness.fakes.push(harness.main)
  ;(await import('../app-windows')).registerMainWindow(harness.main.window)
  harness.dependencies = {
    revealMainWindow: vi.fn<() => void>(),
    appIconPath: '/app/icon.png',
    openLink: vi.fn(),
    parkFollowUpEditHolds: vi.fn<(from: number) => void>(),
    releaseParkedFollowUpEditHolds: vi.fn<(sessionId: string) => void>(),
    handOverParkedFollowUpEditHolds: handOverMock(),
    windowPageCheck: testPageCheck(),
    placement: testPlacement(),
  }
  harness.pageLoads = 0
  const { createSessionPopOutController } = await import('../session-pop-out')
  harness.controller = createSessionPopOutController(harness.dependencies)
  ;(await import('../ipc/session-pop-out-handler')).registerSessionPopOutHandlers(
    harness.controller,
  )
})
