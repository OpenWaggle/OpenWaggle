import type { ExtensionAPI, ExtensionToolContext } from '@earendil-works/pi-coding-agent'
import { WAGGLE_AGREE_TOOL_NAME, type WaggleConfig } from '@openwaggle/waggle-core'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'
import { createPiWaggleExtension } from '../loop.js'
import { registerWaggleAgreeTool } from '../waggle-agree-tool.js'

type RegisteredTool = Parameters<ExtensionAPI['registerTool']>[0]

function config(stopEarlyOnAgreement: boolean) {
  return {
    mode: 'sequential',
    agents: [
      { label: 'A', model: 'p/a', roleDescription: 'A', color: 'blue' },
      { label: 'B', model: 'p/b', roleDescription: 'B', color: 'amber' },
    ],
    stop: { stopEarlyOnAgreement, maxTurns: 4 },
  } satisfies WaggleConfig
}

function registeredTool(isActive?: () => boolean) {
  const registerTool = vi.fn<(tool: RegisteredTool) => void>()
  registerWaggleAgreeTool(
    fromPartial<Pick<ExtensionAPI, 'registerTool'>>({ registerTool }),
    isActive === undefined ? undefined : { isActive },
  )
  const tool = registerTool.mock.calls[0]?.[0]
  if (!tool) throw new Error('waggle_agree was not registered')
  return tool
}

async function run(tool: RegisteredTool, params: Parameters<RegisteredTool['execute']>[1]) {
  return await tool.execute(
    'call-1',
    params,
    undefined,
    undefined,
    fromPartial<ExtensionToolContext>({}),
  )
}

describe('waggle_agree tool', () => {
  it('is named waggle_agree and takes an optional reason', () => {
    const tool = registeredTool()

    expect(tool.name).toBe(WAGGLE_AGREE_TOOL_NAME)
    expect(WAGGLE_AGREE_TOOL_NAME).toBe('waggle_agree')
    expect(JSON.stringify(tool.parameters)).toContain('reason')
    expect(JSON.stringify(tool.parameters)).not.toContain('"required":["reason"')
  })

  it('acknowledges a call, with the reason in its details', async () => {
    const result = await run(registeredTool(), { reason: '  Plan is sound.  ' })

    expect(result.isError).toBeUndefined()
    expect(result.details).toEqual({ kind: 'waggle-agree', reason: 'Plan is sound.' })
  })

  it('acknowledges a call with no reason', async () => {
    const result = await run(registeredTool(), {})

    expect(result.details).toEqual({ kind: 'waggle-agree' })
  })

  it('refuses a call outside a Waggle when the host says it is not active', async () => {
    const result = await run(
      registeredTool(() => false),
      {},
    )

    expect(result.isError).toBe(true)
    expect(result.details).toEqual({ kind: 'waggle-agree-rejected', reason: 'not-in-waggle' })
  })
})

describe('the Waggle extension', () => {
  function registeredNames(stopEarlyOnAgreement: boolean) {
    const registerTool = vi.fn<(tool: RegisteredTool) => void>()
    const extension = createPiWaggleExtension({
      config: config(stopEarlyOnAgreement),
      createTurnMetadata: () => null,
      onTurnComplete: () => ({ continue: false }),
      buildTurnMessage: () => ({ customType: 'turn', content: '', display: false }),
    })
    void extension.factory(
      fromPartial<ExtensionAPI>({ registerTool, on: vi.fn(), sendMessage: vi.fn() }),
    )
    return registerTool.mock.calls.map(([tool]) => tool.name)
  }

  it('offers waggle_agree only while stopEarlyOnAgreement is on', () => {
    expect(registeredNames(true)).toEqual([WAGGLE_AGREE_TOOL_NAME])
    expect(registeredNames(false)).toEqual([])
  })
})
