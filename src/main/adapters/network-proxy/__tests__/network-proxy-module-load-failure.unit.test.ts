import { expect, it, vi } from 'vitest'
import {
  holdRunsUntilHostProxyApplied,
  hostProxyApplied,
  setHostProxySetting,
} from '../network-proxy-module'

vi.mock('../network-proxy-api', () => {
  throw new Error('network-proxy-module.js is missing')
})

// ADR 0107: a module that fails to load leaves requests direct and says so; it never holds a Run.
it('lets a Run start and logs it when the first load of the module fails', async () => {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)

  const applying = setHostProxySetting('http://proxy.example:3128')
  holdRunsUntilHostProxyApplied(applying)
  await hostProxyApplied()

  await expect(applying).resolves.toContain('The proxy could not be applied')
  expect(JSON.stringify(errors.mock.calls)).toContain('Could not apply the proxy')
})
