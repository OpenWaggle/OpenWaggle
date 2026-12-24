import { createServer } from 'node:net'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it } from 'vitest'
import type { HostProxy } from '../../../host-proxy-environment'
import { loadUndici } from '../../undici/undici'
import type { UndiciModule } from '../../undici/undici-module'
import { hostProxyDispatcher } from '../host-proxy-dispatcher'

/** A port nothing listens on. */
async function closedPort() {
  const server = createServer()
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  await new Promise((resolve) => server.close(resolve))
  if (address === null || typeof address === 'string') throw new Error('No port.')
  return address.port
}

function proxyAt(address: string) {
  const proxy: HostProxy = {
    source: 'settings',
    httpProxy: address,
    httpsProxy: address,
    noProxy: '127.0.0.1',
  }
  return proxy
}

/** The messages of a failed request's error and its causes. */
async function failure(undici: UndiciModule, url: string, proxy: HostProxy) {
  const dispatcher = hostProxyDispatcher(undici, proxy)
  try {
    await undici.fetch(url, { dispatcher })
    return 'answered'
  } catch (error) {
    const messages: string[] = []
    for (let cause: unknown = error; cause instanceof Error; cause = cause.cause) {
      messages.push(cause.message)
    }
    return messages.join(' <- ')
  } finally {
    await dispatcher.close()
  }
}

describe("the Host proxy's dispatcher", () => {
  it('names the proxy for a request that could not reach it', async () => {
    const port = await closedPort()

    const message = await failure(
      await loadUndici(),
      'http://model.proxy-test.invalid/v1',
      proxyAt(`http://127.0.0.1:${port}`),
    )

    expect(message).toContain(`The proxy http://127.0.0.1:${port} failed`)
  })

  // A local model on the proxy's port: the request went direct, so the proxy is not to blame.
  it('does not name the proxy for a direct request that fails on its port', async () => {
    const port = await closedPort()

    const message = await failure(
      await loadUndici(),
      `http://127.0.0.1:${port}/v1`,
      proxyAt(`http://proxy.proxy-test.invalid:${port}`),
    )

    expect(message).toMatch(/ECONNREFUSED|fetch failed/u)
    expect(message).not.toContain('The proxy')
  })

  // Pi's `configureHttpDispatcher`: undici can emit a Client error while ending a body mid-stream.
  it("builds Pi's dispatcher: an error a client emits is heard, not thrown", async () => {
    const undici = await loadUndici()
    const options: unknown[] = []
    class EnvHttpProxyAgent extends undici.EnvHttpProxyAgent {
      constructor(given: ConstructorParameters<UndiciModule['EnvHttpProxyAgent']>[0]) {
        super(given)
        options.push(given)
      }
    }
    hostProxyDispatcher(
      fromPartial<UndiciModule>({ ...undici, EnvHttpProxyAgent }),
      proxyAt('http://proxy.invalid:1'),
    )
    const given = options[0]
    if (typeof given !== 'object' || given === null) throw new Error('No options.')
    const clientFactory: unknown = Reflect.get(given, 'clientFactory')
    const factory: unknown = Reflect.get(given, 'factory')
    if (typeof clientFactory !== 'function' || typeof factory !== 'function') {
      throw new Error('No client factories.')
    }

    const dispatchers: unknown[] = [
      Reflect.apply(clientFactory, undefined, [new URL('http://proxy.invalid:1'), {}]),
      Reflect.apply(factory, undefined, ['http://model.invalid', { connections: 1 }]),
      Reflect.apply(factory, undefined, ['http://model.invalid', {}]),
    ]

    expect(given).toMatchObject({
      allowH2: false,
      proxyTunnel: true,
      connect: { autoSelectFamilyAttemptTimeout: 2_000 },
    })
    for (const dispatcher of dispatchers) {
      const emit: unknown = Reflect.get(Object(dispatcher), 'emit')
      if (typeof emit !== 'function') throw new Error('Not an emitter.')
      expect(() =>
        Reflect.apply(emit, dispatcher, ['error', new Error('ended mid-stream')]),
      ).not.toThrow()
    }
  })
})
