import type { BashOperations } from '@earendil-works/pi-coding-agent'
import { expect, it, vi } from 'vitest'
import { withShellProxyPasswordRedaction } from '../shell-proxy-password'

const secretsOf = vi.hoisted(() => vi.fn(async (_environment: unknown) => ['s3cret']))

vi.mock('../../../network-proxy/network-proxy-module', () => ({ proxySecretsOf: secretsOf }))

function shell() {
  const exec = vi.fn<BashOperations['exec']>(async () => ({ exitCode: 0 }))
  return { exec, wrapped: withShellProxyPasswordRedaction({ exec }) }
}

// ADR 0107: the secret list is the network proxy module's, which only a proxy address with an @ loads.
it('loads nothing for a command whose proxy address has no credentials', async () => {
  const { exec, wrapped } = shell()

  for (const env of [
    {},
    { HTTPS_PROXY: 'http://proxy.example:3128', NO_PROXY: 'ana@corp.example' },
  ]) {
    await wrapped.exec('ls', '/workspace', { env, onData: () => undefined })
  }

  expect(secretsOf).not.toHaveBeenCalled()
  expect(exec).toHaveBeenCalledTimes(2)
})

it('never starts a command with a password when the module cannot give its secret list', async () => {
  const { exec, wrapped } = shell()
  secretsOf.mockRejectedValueOnce(new Error('network-proxy-module.js is missing'))

  await expect(
    wrapped.exec('env', '/workspace', {
      env: { https_proxy: 'http://ana:s3cret@proxy.example:3128' },
      onData: () => undefined,
    }),
  ).rejects.toThrow('network-proxy-module.js is missing')
  expect(exec).not.toHaveBeenCalled()
})

it('hands the module the addresses of the proxy variables only', async () => {
  const { wrapped } = shell()
  const address = 'http://ana:s3cret@proxy.example:3128'

  await wrapped.exec('ls', '/workspace', {
    env: { ALL_PROXY: address, npm_config_https_proxy: address, NO_PROXY: 'ana@corp.example' },
    onData: () => undefined,
  })

  expect(secretsOf).toHaveBeenCalledWith([address, address])
})
