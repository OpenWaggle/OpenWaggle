import type { ExtensionAPI, InlineExtension } from '@earendil-works/pi-coding-agent'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'

const warnings = vi.hoisted<{ calls: { message: string; data: unknown }[] }>(() => ({ calls: [] }))

vi.mock('../../../../logger', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../../logger')>()
  return {
    ...original,
    createLogger: (namespace: string) => ({
      ...original.createLogger(namespace),
      warn: (message: string, data?: unknown) => {
        warnings.calls.push({ message, data })
      },
    }),
  }
})

const { openWaggleWebAccessExtension } = await import('../web-access-extension')

function factoryOf(extension: InlineExtension) {
  if (typeof extension === 'function') return extension
  return extension.factory
}

/** Nothing is registered when the load fails. */
function untouchedPi(registered: unknown[]) {
  return fromPartial<ExtensionAPI>({
    registerTool: (tool: unknown) => registered.push(tool),
    on: (event: unknown) => registered.push(event),
  })
}

describe('a web access module that does not load', () => {
  // Pi records a failed inline extension and carries on, and nothing else reports it: without
  // this line a Session would lose web search with no trace of why.
  it('logs why once and still fails the extension, so Pi records it', async () => {
    const failure = new Error('/app/out/main/web-access-module.js is not there')
    const extension = openWaggleWebAccessExtension(() => Promise.reject(failure))

    const registered: unknown[] = []

    await expect(factoryOf(extension)(untouchedPi(registered))).rejects.toBe(failure)

    expect(registered).toEqual([])
    expect(warnings.calls).toEqual([
      {
        message: 'Could not load web search; this Session has no web search tools',
        data: { error: '/app/out/main/web-access-module.js is not there' },
      },
    ])
  })
})
