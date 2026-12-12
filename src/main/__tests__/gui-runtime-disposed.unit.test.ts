import { afterEach, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp', isPackaged: false, getVersion: () => '0.0.0' },
  ipcMain: { handle: vi.fn(), on: vi.fn() },
}))

const { disposeGuiRuntime, isGuiRuntimeDisposed, resetGuiRuntimeForTests } =
  await import('../gui-runtime')

afterEach(() => resetGuiRuntimeForTests())

// Windows that close while the app quits, as its runtime is being disposed, must already see it as
// gone, so their Follow-up edit holds are not released then.
it('is disposed from the moment its disposal begins', async () => {
  expect(isGuiRuntimeDisposed()).toBe(false)

  const disposing = disposeGuiRuntime()

  expect(isGuiRuntimeDisposed()).toBe(true)
  await disposing
  expect(isGuiRuntimeDisposed()).toBe(true)
})
