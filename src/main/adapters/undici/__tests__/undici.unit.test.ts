import { afterEach, describe, expect, it, vi } from 'vitest'

const emitted = vi.hoisted(() => ({ Agent: class Agent {} }))

vi.mock('../undici-module', () => ({ loadUndiciModule: vi.fn(() => emitted) }))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

/**
 * Each test imports the module afresh: it holds the process's undici once loaded, so the order of
 * the calls is the behaviour.
 */
describe("the process's undici", () => {
  // The secure MCP fetch, the web search fork and Pi's dispatcher code share one undici, as they
  // did when each imported the package: one module state, one set of classes for `instanceof`.
  it("is, in a built app, the emitted file's undici, loaded once by whichever asks first", async () => {
    vi.stubGlobal('__OW_MAIN_LAZY_MODULES__', true)
    const { loadUndici, undiciModule } = await import('../undici')
    const { loadUndiciModule } = await import('../undici-module')
    expect(loadUndiciModule).not.toHaveBeenCalled()

    await expect(loadUndici()).resolves.toBe(emitted)
    expect(undiciModule()).toBe(emitted)
    await expect(loadUndici()).resolves.toBe(emitted)

    expect(loadUndiciModule).toHaveBeenCalledTimes(1)
  })

  // A missing or unreadable file fails the MCP request that needed it, not every one after it.
  it('rejects when the file cannot be loaded, and loads it on the next call', async () => {
    vi.stubGlobal('__OW_MAIN_LAZY_MODULES__', true)
    const { loadUndici } = await import('../undici')
    const { loadUndiciModule } = await import('../undici-module')
    vi.mocked(loadUndiciModule).mockImplementationOnce(() => {
      throw new Error("Cannot find module '/app/out/main/undici-module.js'")
    })

    await expect(loadUndici()).rejects.toThrow('Cannot find module')
    await expect(loadUndici()).resolves.toBe(emitted)
    expect(loadUndiciModule).toHaveBeenCalledTimes(2)
  })

  it('is the package where no build emitted the file, as in tests and unbundled runs', async () => {
    const { loadUndici } = await import('../undici')
    const { loadUndiciModule } = await import('../undici-module')

    const undici = await loadUndici()

    expect(undici.Dispatcher1Wrapper).toBe((await import('undici')).Dispatcher1Wrapper)
    expect(loadUndiciModule).not.toHaveBeenCalled()
  })
})
