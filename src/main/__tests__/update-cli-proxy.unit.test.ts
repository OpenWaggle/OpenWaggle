import { expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  applyProxy: vi.fn(async () => null),
  fetch: vi.fn(async () => {
    throw new Error('offline')
  }),
}))

vi.mock('electron', () => ({
  app: { isPackaged: false, getVersion: () => '1.0.0-beta.25', on: vi.fn(), off: vi.fn() },
  session: { defaultSession: {} },
}))
vi.mock('electron-updater', () => ({ autoUpdater: {} }))
vi.mock('../adapters/network-proxy/network-proxy-module', () => ({
  applyPiNetworkProxy: mocks.applyProxy,
}))
vi.mock('../local-session-cli-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../local-session-cli-client')>()),
  assertCliAgentMayUseOwnerAuthority: vi.fn(),
}))

const { runUpdateCli } = await import('../update-cli')

// ADR 0107: `openwaggle update` reaches the release feed through the Host's proxy, as the app does.
it("applies the Host's proxy, Electron's sessions included, before it checks for an update", async () => {
  vi.stubGlobal('fetch', mocks.fetch)
  const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)

  await runUpdateCli(['--version', '99.0.0', '--check'])

  expect(mocks.applyProxy).toHaveBeenCalledWith({
    app: expect.anything(),
    session: { defaultSession: {} },
  })
  expect(mocks.fetch).toHaveBeenCalled()
  expect(mocks.applyProxy.mock.invocationCallOrder[0]).toBeLessThan(
    mocks.fetch.mock.invocationCallOrder[0] ?? 0,
  )
  stderr.mockRestore()
  vi.unstubAllGlobals()
})
