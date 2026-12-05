import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'
import { undiciModule } from '../../../undici/undici'
import type { UndiciModule } from '../../../undici/undici-module'
import { PI_UNDICI_IMPORTS } from '../pi-undici-imports'

const undici = vi.hoisted(() => ({
  Client: class Client {
    readonly origin: string
    constructor(origin: string) {
      this.origin = origin
    }
  },
  Pool: class Pool {
    readonly origin: string
    constructor(origin: string) {
      this.origin = origin
    }
  },
  EnvHttpProxyAgent: class EnvHttpProxyAgent {
    readonly options: object
    constructor(options: object) {
      this.options = options
    }
  },
  setGlobalDispatcher: vi.fn(),
  install: vi.fn(),
}))

vi.mock('../../../undici/undici', () => ({ undiciModule: vi.fn(() => undici) }))

type Dispatcher = Parameters<UndiciModule['setGlobalDispatcher']>[0]

/**
 * What the main bundle resolves Pi's `undici` import to. One test: undici loads on the stand-in's
 * first use, so the order of its steps is the behaviour. The stand-in is imported in the test,
 * since the calls a module makes while a test file's own imports load are cleared before it runs.
 */
describe("the stand-in for Pi's undici", () => {
  it('exports the names Pi uses, each the undici export of that name, and loads undici on the first use', async () => {
    const standIn = await import('../pi-undici')

    expect(Object.keys(standIn).toSorted()).toEqual(Object.keys(PI_UNDICI_IMPORTS).toSorted())
    expect(undiciModule).not.toHaveBeenCalled()

    const client: unknown = Reflect.construct(standIn.Client, ['http://127.0.0.1:1'])
    const pool: unknown = Reflect.construct(standIn.Pool, ['http://127.0.0.1:2'])
    const agent: unknown = Reflect.construct(standIn.EnvHttpProxyAgent, [{ allowH2: false }])
    const dispatcher = fromPartial<Dispatcher>({})
    standIn.setGlobalDispatcher(dispatcher)
    standIn.install()

    expect(client).toBeInstanceOf(undici.Client)
    expect(client).toMatchObject({ origin: 'http://127.0.0.1:1' })
    expect(pool).toBeInstanceOf(undici.Pool)
    expect(pool).toMatchObject({ origin: 'http://127.0.0.1:2' })
    expect(agent).toBeInstanceOf(undici.EnvHttpProxyAgent)
    expect(agent).toMatchObject({ options: { allowH2: false } })
    expect(undici.setGlobalDispatcher).toHaveBeenCalledWith(dispatcher)
    expect(undici.install).toHaveBeenCalledOnce()
  })
})
