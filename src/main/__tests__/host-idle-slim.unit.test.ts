import { afterEach, describe, expect, it, vi } from 'vitest'

const piCache = vi.hoisted(() => ({ release: vi.fn() }))
const logger = vi.hoisted(() => ({ debug: vi.fn(), info: vi.fn() }))

vi.mock('../logger', () => ({ createLogger: () => logger }))

vi.mock('../adapters/pi/pi-parsed-session-file-cache', () => ({
  releaseParsedPiSessionFiles: piCache.release,
}))

import { defaultSessionEmbeddingModel } from '../adapters/multilingual-e5-session-embedding-model'
import { HOST_IDLE_SLIM_DELAY_MS, hostBackgroundGate } from '../application/host-background-gate'
import { installHostIdleSlim } from '../host-idle-slim'
import { hostMcpConnectionPool } from '../mcp-runtime-layers'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('idle-slim Session Host (decision 4)', () => {
  it('closes idle MCP servers, ends the embedding process, releases parsed Pi files and collects once no client is attached', async () => {
    vi.useFakeTimers()
    const gc = vi.fn()
    vi.stubGlobal('gc', gc)
    const closeIdle = vi.spyOn(hostMcpConnectionPool, 'closeIdleSessions').mockResolvedValue()
    const dispose = vi.spyOn(defaultSessionEmbeddingModel, 'dispose').mockReturnValue(true)
    const uninstall = installHostIdleSlim()
    expect(hostBackgroundGate.isOpen).toBe(false)

    const detach = hostBackgroundGate.clientAttached()
    detach()
    await vi.advanceTimersByTimeAsync(HOST_IDLE_SLIM_DELAY_MS)

    expect(closeIdle).toHaveBeenCalledTimes(1)
    expect(dispose).toHaveBeenCalledTimes(1)
    expect(piCache.release).toHaveBeenCalledTimes(1)
    expect(gc).toHaveBeenCalledTimes(1)
    expect(logger.debug).not.toHaveBeenCalled()
    uninstall()
  })

  it('logs once, at debug level, that a Host started without --expose-gc cannot collect', async () => {
    vi.stubGlobal('gc', undefined)
    vi.spyOn(hostMcpConnectionPool, 'closeIdleSessions').mockResolvedValue()
    vi.spyOn(defaultSessionEmbeddingModel, 'dispose').mockReturnValue(true)
    // The gate slims at most once a minute, so run the slim hook itself twice.
    const slimHooks: (() => void | Promise<void>)[] = []
    vi.spyOn(hostBackgroundGate, 'onSlim').mockImplementation((hook) => {
      slimHooks.push(hook)
      return () => undefined
    })
    installHostIdleSlim()
    logger.info.mockClear()

    for (const slim of [...slimHooks, ...slimHooks]) await slim()

    expect(slimHooks).toHaveLength(1)
    expect(logger.info).toHaveBeenCalledTimes(2)
    expect(logger.debug).toHaveBeenCalledOnce()
    expect(logger.debug).toHaveBeenCalledWith(expect.stringContaining('--expose-gc'))
  })
})
