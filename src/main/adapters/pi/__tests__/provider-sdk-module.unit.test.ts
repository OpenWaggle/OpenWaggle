import { describe, expect, it, vi } from 'vitest'
import { lazyProviderSdkClass } from '../provider-sdk-module'

class Client {
  static readonly APIError = class APIError extends Error {}
  readonly apiKey: string
  /** The class the constructor ran for, as the SDK's own code would read `new.target`. */
  readonly constructedAs: unknown
  constructor(options: { readonly apiKey: string }) {
    this.apiKey = options.apiKey
    this.constructedAs = new.target
  }
  describe() {
    return `client for ${this.apiKey}`
  }
}

function standIn() {
  const load = vi.fn(() => Client)
  return { load, Client: lazyProviderSdkClass(load) }
}

describe('a provider SDK class that loads on first use', () => {
  // Pi imports the class whenever it loads the API module, which can be long before any request.
  it('loads nothing until Pi uses the class', () => {
    const sdk = standIn()

    expect(typeof sdk.Client).toBe('function')
    expect(sdk.load).not.toHaveBeenCalled()
  })

  it('constructs the SDK class, loading it once', () => {
    const sdk = standIn()

    const first: unknown = Reflect.construct(sdk.Client, [{ apiKey: 'sk-1' }])
    const second: unknown = Reflect.construct(sdk.Client, [{ apiKey: 'sk-2' }])

    expect(first).toBeInstanceOf(Client)
    expect(first).toBeInstanceOf(sdk.Client)
    expect(first instanceof Client && first.describe()).toBe('client for sk-1')
    expect(second).toMatchObject({ apiKey: 'sk-2' })
    expect(sdk.load).toHaveBeenCalledTimes(1)
  })

  it('constructs for the SDK class itself, not for the stand-in Pi holds', () => {
    const sdk = standIn()
    class Subclass extends Client {}

    const plain: unknown = Reflect.construct(sdk.Client, [{ apiKey: 'sk-1' }])
    const subclassed: unknown = Reflect.construct(sdk.Client, [{ apiKey: 'sk-2' }], Subclass)

    expect(plain).toMatchObject({ constructedAs: Client })
    expect(subclassed).toMatchObject({ constructedAs: Subclass })
  })

  it('reads static members and constructs a subclass as the SDK class', () => {
    const sdk = standIn()
    class Subclass extends Client {}

    const made: unknown = Reflect.construct(sdk.Client, [{ apiKey: 'sk-3' }], Subclass)

    expect(Reflect.get(sdk.Client, 'APIError')).toBe(Client.APIError)
    expect(made).toBeInstanceOf(Subclass)
    expect(made).toMatchObject({ apiKey: 'sk-3' })
  })

  it('fails the construction when the SDK does not load', () => {
    const StandIn = lazyProviderSdkClass(() => {
      throw new Error('openai-module.js is missing')
    })

    expect(() => Reflect.construct(StandIn, [])).toThrow('openai-module.js is missing')
  })
})
