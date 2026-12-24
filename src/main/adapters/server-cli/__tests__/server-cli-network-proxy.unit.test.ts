import { afterEach, expect, it, vi } from 'vitest'
import { runProvidersCli } from '../providers-cli'
import { runSetupCli } from '../setup-cli'
import { runStandaloneUpdateCli } from '../standalone-update-cli'
import { createFakeServerSystem } from './server-cli.test-support'
import { makeSetupDeps } from './setup-cli.test-support'
import { setUp } from './standalone-update-cli.test-support'
import { removeTemporaryDirectories } from './standalone-update.test-support'

const applyProxy = vi.hoisted(() => vi.fn<() => Promise<string | null>>(async () => null))

vi.mock('../../network-proxy/network-proxy-module', () => ({ applyPiNetworkProxy: applyProxy }))

afterEach(async () => {
  vi.useRealTimers()
  applyProxy.mockReset().mockResolvedValue(null)
  await removeTemporaryDirectories()
})

const firstCall = (mock: { mock: { invocationCallOrder: number[] } }) =>
  mock.mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY

// ADR 0107: a command that reaches the internet goes through the Host's proxy, as the app does.
it("applies the Host's proxy before the standalone update reads its release feed", async () => {
  const { dependencies } = await setUp()

  expect(await runStandaloneUpdateCli(['--check'], dependencies)).toBe(0)

  expect(applyProxy).toHaveBeenCalledOnce()
  expect(firstCall(applyProxy)).toBeLessThan(firstCall(vi.mocked(dependencies.fetch)))
})

it("applies the Host's proxy before a provider sign-in, and before setup's", async () => {
  const { deps } = makeSetupDeps({
    system: createFakeServerSystem({ files: {} }).system,
    hostRunning: true,
  })

  await runProvidersCli(['list'], deps.providers)
  expect(firstCall(applyProxy)).toBeLessThan(
    firstCall(vi.mocked(deps.providers.runtime.listProviders)),
  )
  applyProxy.mockClear()

  await runSetupCli(['--yes', '--no-service', '--skip-providers'], deps)
  expect(applyProxy).toHaveBeenCalledOnce()
})

it('applies nothing for a command that only prints its help', async () => {
  const { dependencies } = await setUp()
  const { deps } = makeSetupDeps({ system: createFakeServerSystem({ files: {} }).system })

  await runStandaloneUpdateCli(['--help'], dependencies)
  await runProvidersCli(['--help'], deps.providers)
  await runSetupCli(['--help'], deps)

  expect(applyProxy).not.toHaveBeenCalled()
})

const PROBLEM = 'The proxy http://proxy.example:3128 could not be applied: boom'
const WARNING = `Warning: ${PROBLEM}. Requests go straight to the internet.\n`

// The command goes on direct and says so in one line; its output and exit code stay as they are.
it('warns on stderr when the proxy cannot be applied, and runs as it would without it', async () => {
  const { dependencies, output } = await setUp()
  const { deps, stderr } = makeSetupDeps({
    system: createFakeServerSystem({ files: {} }).system,
    hostRunning: true,
  })
  applyProxy.mockResolvedValue(PROBLEM)

  expect(await runStandaloneUpdateCli(['--check'], dependencies)).toBe(0)
  expect(output.stderr).toBe(WARNING)
  await runProvidersCli(['list'], deps.providers)
  await runSetupCli(['--yes', '--no-service', '--skip-providers'], deps)

  // providers, then setup, each with one line.
  expect(stderr()).toBe(WARNING.repeat(2))
  expect(deps.providers.runtime.listProviders).toHaveBeenCalled()
})

it('leaves a proxy step that takes over 30 seconds behind, and goes on', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const { dependencies, output } = await setUp()
  applyProxy.mockReturnValue(new Promise(() => undefined))

  const exitCode = runStandaloneUpdateCli(['--check'], dependencies)
  await vi.advanceTimersByTimeAsync(30_000)

  await expect(exitCode).resolves.toBe(0)
  expect(output.stderr).toBe(
    'Warning: The proxy was not applied within 30 seconds. Requests go straight to the internet.\n',
  )
  expect(dependencies.fetch).toHaveBeenCalled()
})
