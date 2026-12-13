import * as piCodingAgent from '@earendil-works/pi-coding-agent'
import { describe, expect, it, vi } from 'vitest'
import { piCodingAgentModule, withLazyExports } from '../pi-coding-agent-module'

/** A namespace as a bundler writes one: each export a getter of the module's own binding. */
function namespace() {
  let theme = 'dark'
  const module = {
    get theme() {
      return theme
    },
    setTheme: (next: string) => {
      theme = next
    },
  }
  return module
}

describe("Pi's index with the terminal UI's exports read on first use", () => {
  it('reads an export the index kept from the index each time, as an import of it does', () => {
    const index = namespace()
    const module = withLazyExports(index, ['main'], () => ({ main: 'main' }))

    expect(Reflect.get(module, 'theme')).toBe('dark')
    index.setTheme('light')

    expect(Reflect.get(module, 'theme')).toBe('light')
  })

  it("loads the terminal UI's modules when one of their exports is first read, and once", () => {
    const main = () => undefined
    const load = vi.fn(() => ({ main, InteractiveMode: class {} }))
    const module = withLazyExports(namespace(), ['main', 'InteractiveMode'], load)

    expect(load).not.toHaveBeenCalled()
    expect(Reflect.get(module, 'main')).toBe(main)
    expect(Reflect.get(module, 'InteractiveMode')).toBe(load.mock.results[0]?.value.InteractiveMode)
    expect(Reflect.get(module, 'main')).toBe(main)

    expect(load).toHaveBeenCalledOnce()
  })

  // An extension's `import * as pi` and a loader's own bookkeeping list the names of a module.
  it('lists every export, without loading anything', () => {
    const load = vi.fn(() => ({ main: 'main' }))
    const module = withLazyExports(namespace(), ['main'], load)

    expect(Object.keys(module)).toEqual(['theme', 'setTheme', 'main'])
    expect('main' in module).toBe(true)
    expect(load).not.toHaveBeenCalled()
  })

  // The file is missing or does not load: the read fails then, and a later read tries again.
  it('fails the read of such an export when the modules cannot be loaded', () => {
    const load = vi
      .fn<() => object>()
      .mockImplementationOnce(() => {
        throw new Error('Cannot find module pi-interactive-module.js')
      })
      .mockImplementation(() => ({ main: 'main' }))
    const module = withLazyExports(namespace(), ['main'], load)

    expect(() => Reflect.get(module, 'main')).toThrow('Cannot find module')
    expect(Reflect.get(module, 'theme')).toBe('dark')
    expect(Reflect.get(module, 'main')).toBe('main')
  })

  // From source Pi's index exports everything and no file is emitted beside a bundle.
  it("is Pi's whole index when read from source, the terminal UI included", () => {
    expect(Object.keys(piCodingAgentModule).toSorted()).toEqual(
      Object.keys(piCodingAgent).toSorted(),
    )
    expect(Reflect.get(piCodingAgentModule, 'InteractiveMode')).toBe(piCodingAgent.InteractiveMode)
    expect(Reflect.get(piCodingAgentModule, 'createAgentSession')).toBe(
      piCodingAgent.createAgentSession,
    )
  })
})
