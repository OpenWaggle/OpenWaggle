import { afterEach, expect, it, vi } from 'vitest'
import { runProvidersCli } from '../providers-cli'
import { runSetupCli } from '../setup-cli'
import { runStandaloneUpdateCli } from '../standalone-update-cli'
import { createFakeServerSystem } from './server-cli.test-support'
import { makeSetupDeps } from './setup-cli.test-support'
import { setUp } from './standalone-update-cli.test-support'
import { removeTemporaryDirectories } from './standalone-update.test-support'

const applyProxy = vi.hoisted(() => vi.fn(async () => null))

vi.mock('../../network-proxy/network-proxy-module', () => ({ applyPiNetworkProxy: applyProxy }))

afterEach(async () => {
  applyProxy.mockClear()
  await removeTemporaryDirectories()
})

const firstCall = (mock: { mock: { invocationCallOrder: number[] } }) =>
  mock.mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY

// ADR 0107: a command that reaches the internet goes through the Host's proxy, as the app does.
it("applies the Host's proxy before the standalone update reads its release feed", async () => {
  const { dependencies } = await setUp()

  expect(await runStandaloneUpdateCli(['--check'], dependencies)).toBe(0)

  expect(applyProxy).toHaveBeenCalledWith()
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
  expect(applyProxy).toHaveBeenCalledWith()
})

it('applies nothing for a command that only prints its help', async () => {
  const { dependencies } = await setUp()
  const { deps } = makeSetupDeps({ system: createFakeServerSystem({ files: {} }).system })

  await runStandaloneUpdateCli(['--help'], dependencies)
  await runProvidersCli(['--help'], deps.providers)
  await runSetupCli(['--help'], deps)

  expect(applyProxy).not.toHaveBeenCalled()
})
