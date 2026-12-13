import { afterEach, expect, it, vi } from 'vitest'

/*
 * A window whose role argument cannot be read is never the whole app. It logs the argument and
 * closes, and nothing renders or loads.
 */
const mocks = vi.hoisted(() => ({
  error: vi.fn(),
  createRoot: vi.fn(),
  startInitialRouteLoad: vi.fn(async () => undefined),
  startWindowErrorReporting: vi.fn(),
}))

vi.mock('@/shared/lib/window-role', () => ({
  windowRole: () => ({ kind: 'unreadable', argument: '--openwaggle-window-role=???' }),
}))
vi.mock('@/shared/lib/logger', () => ({
  createRendererLogger: () => ({
    error: mocks.error,
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
  }),
}))
vi.mock('react-dom/client', () => ({ createRoot: mocks.createRoot }))
vi.mock('../router', () => ({ startInitialRouteLoad: mocks.startInitialRouteLoad }))
vi.mock('../window-error-reporting', () => ({
  startWindowErrorReporting: mocks.startWindowErrorReporting,
}))
vi.mock('../App', () => ({ App: () => null }))

afterEach(() => {
  vi.restoreAllMocks()
})

it('logs the unreadable role and closes the window without starting the app', async () => {
  const close = vi.spyOn(window, 'close').mockImplementation(() => undefined)

  await import('../main')

  expect(mocks.error).toHaveBeenCalledExactlyOnceWith('Unreadable window role', {
    argument: '--openwaggle-window-role=???',
  })
  expect(close).toHaveBeenCalledOnce()
  expect(mocks.createRoot).not.toHaveBeenCalled()
  expect(mocks.startInitialRouteLoad).not.toHaveBeenCalled()
  expect(mocks.startWindowErrorReporting).not.toHaveBeenCalled()
})
