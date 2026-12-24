import { afterEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  applyProxy: vi.fn<(sessions: unknown) => Promise<string | null>>(async () => null),
  executeLocal: vi.fn(async () => ({
    contract: 'local-update-v1',
    response: { contractVersion: 1, updateChannel: 'alpha' },
  })),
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
  createLocalSessionCliClientInput: vi.fn(async () => ({ clientKind: 'cli' })),
}))
vi.mock('../session-host/local-session-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../session-host/local-session-client')>()),
  executeLocalSessionCommand: mocks.executeLocal,
}))

const { runUpdateCli } = await import('../update-cli')
const { electronProxySessions } = await import('../adapters/electron/electron-proxy-sessions')

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

// ADR 0107: `openwaggle update` reaches the release feed through the Host's proxy, as the app does.
it("applies the Host's proxy, Electron's sessions included, before it checks for an update", async () => {
  vi.stubGlobal('fetch', mocks.fetch)
  const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)

  await runUpdateCli(['--version', '99.0.0', '--check'])

  expect(mocks.applyProxy).toHaveBeenCalledWith(electronProxySessions)
  expect(mocks.fetch).toHaveBeenCalled()
  expect(mocks.applyProxy.mock.invocationCallOrder[0]).toBeLessThan(
    mocks.fetch.mock.invocationCallOrder[0] ?? 0,
  )
  stderr.mockRestore()
  vi.unstubAllGlobals()
})

// install.sh waits on `--check --json`: its time limit covers the proxy step, so a settings file
// that never answers or a proxy module that never loads still ends in the timeout envelope.
it('gives up on a proxy step that never finishes in time to report the saved channel', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
  mocks.applyProxy.mockReturnValueOnce(new Promise(() => undefined))

  const result = runUpdateCli(['--check', '--json'])
  await vi.advanceTimersByTimeAsync(30_000)

  await expect(result).resolves.toEqual({ exitCode: 7, updaterOwnsExit: false })
  expect(JSON.parse(String(stderr.mock.calls[0]?.[0]))).toMatchObject({
    type: 'error',
    error: { kind: 'timeout' },
    savedChannel: 'alpha',
  })
})

it('warns on stderr when the proxy cannot be applied, and checks as it would without it', async () => {
  vi.stubGlobal('fetch', mocks.fetch)
  const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
  mocks.applyProxy.mockResolvedValueOnce(
    'The proxy http://proxy.example:3128 could not be applied: boom',
  )

  await runUpdateCli(['--version', '99.0.0', '--check'])

  expect(String(stderr.mock.calls[0]?.[0])).toBe(
    'Warning: The proxy http://proxy.example:3128 could not be applied: boom. Requests go straight to the internet.\n',
  )
  expect(mocks.fetch).toHaveBeenCalled()
  vi.unstubAllGlobals()
})
