import * as Effect from 'effect/Effect'
import { expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => Effect.Effect<unknown, unknown>>(),
  save: vi.fn(async () => ({ ok: true })),
}))

vi.mock('../typed-ipc', () => ({
  typedHandle: (name: string, handler: (...args: unknown[]) => Effect.Effect<unknown, unknown>) => {
    mocks.handlers.set(name, handler)
  },
}))
vi.mock('../../adapters/network-proxy/network-proxy-module', () => ({
  readNetworkProxyState: vi.fn(),
  saveNetworkProxy: mocks.save,
}))

const { registerNetworkProxyHandlers } = await import('../network-proxy-handler')

function save(address: unknown) {
  const handler = mocks.handlers.get('network-proxy:save')
  if (handler === undefined) throw new Error('network-proxy:save is not registered')
  return Effect.runPromise(Effect.result(handler(undefined, address)))
}

// '' would remove the saved proxy: a malformed request must not clear it.
it('refuses a proxy address that is not a string, and saves one that is', async () => {
  registerNetworkProxyHandlers()

  for (const address of [undefined, null, 8080, { address: 'http://proxy' }]) {
    expect((await save(address))._tag).toBe('Failure')
  }
  expect(mocks.save).not.toHaveBeenCalled()

  expect(await save('http://proxy.example:3128')).toEqual(
    expect.objectContaining({ _tag: 'Success', success: { ok: true } }),
  )
  expect(mocks.save).toHaveBeenCalledWith('http://proxy.example:3128')
})
