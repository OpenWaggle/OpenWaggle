import type { Context, Model } from '@earendil-works/pi-ai'
import { stream as streamBedrock } from '@earendil-works/pi-ai/api/bedrock-converse-stream'
import { AMAZON_BEDROCK_MODELS } from '@earendil-works/pi-ai/providers/amazon-bedrock.models'
import { normalizeContext } from '@earendil-works/pi-ai/utils/transcript'
import { describe, expect, it } from 'vitest'
import {
  BEDROCK_LOOPBACK_ENV as ENV,
  withBedrockServer as withServer,
} from './bedrock-loopback-server.test-utils'

/**
 * Amazon Ergo 1.0 reached Bedrock before Pi's catalog, so the pi-ai patch added its cross-Region
 * inference profiles until Pi 1.10.0 listed them itself. These tests pin what OpenWaggle now gets
 * from Pi's entries: both profiles and no other, no thinking levels (Pi's entries set no
 * `thinkingLevelMap`, so no `reasoning_effort` is sent), and no cache points, which the patched
 * Bedrock transport writes for Claude only.
 */

const GLOBAL_ERGO = 'global.amazon.ergo-1.0'
const US_ERGO = 'us.amazon.ergo-1.0'

/** Looked up by string, so a catalog without Ergo fails the test instead of the type check. */
const BEDROCK_MODELS: Readonly<Record<string, Model<'bedrock-converse-stream'> | undefined>> =
  AMAZON_BEDROCK_MODELS

/** A Converse content block, as far as these tests read it. */
interface ContentBlock {
  readonly text?: string
  readonly reasoningContent?: unknown
  readonly cachePoint?: unknown
}

interface ConverseBody {
  readonly additionalModelRequestFields?: { readonly reasoning_effort?: string }
  readonly messages?: readonly { readonly content: readonly ContentBlock[] }[]
  readonly system?: readonly ContentBlock[]
}

function parseBody(body: string) {
  const parsed: unknown = JSON.parse(body)
  if (typeof parsed !== 'object' || parsed === null) throw new Error('Not a JSON object')
  const converse: ConverseBody = parsed
  return converse
}

function ergo(id = GLOBAL_ERGO) {
  const model = BEDROCK_MODELS[id]
  if (!model) throw new Error(`${id} is not in the Bedrock catalog`)
  return model
}

function contextWithReasoning() {
  const context: Context = {
    messages: [
      { role: 'system', content: 'You are a coding assistant.', timestamp: 0 },
      { role: 'user', content: 'hello', timestamp: 1 },
      {
        role: 'assistant',
        content: [
          { type: 'thinking', thinking: 'The user greets me.', thinkingSignature: '' },
          { type: 'text', text: 'Hello.' },
        ],
        api: 'bedrock-converse-stream',
        provider: 'amazon-bedrock',
        model: GLOBAL_ERGO,
        usage: {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
        stopReason: 'stop',
        timestamp: 2,
      },
      { role: 'user', content: 'and now?', timestamp: 3 },
    ],
  }
  return context
}

async function sentBody(reasoning: 'low' | 'medium' | 'max' | undefined) {
  return withServer(async (baseUrl, requests) => {
    await streamBedrock({ ...ergo(), baseUrl }, normalizeContext(contextWithReasoning()), {
      region: 'eu-west-1',
      maxRetries: 0,
      env: ENV,
      ...(reasoning ? { reasoning } : {}),
    }).result()
    return parseBody(requests[0]?.body ?? '{}')
  })
}

describe('Amazon Ergo on Bedrock', () => {
  it("lists Pi's Global and US inference profiles and no other", () => {
    expect(ergo(GLOBAL_ERGO)).toMatchObject({
      name: 'Ergo 1.0 (Global)',
      api: 'bedrock-converse-stream',
      provider: 'amazon-bedrock',
      reasoning: true,
      input: ['text'],
      maxTokens: 131_072,
      cost: { input: 1, output: 3, cacheRead: 0.03, cacheWrite: 1.25 },
    })
    expect(ergo(US_ERGO)).toMatchObject({
      name: 'Ergo 1.0 (US)',
      cost: { input: 1.1, output: 3.3, cacheRead: 0.033, cacheWrite: 1.375 },
    })
    expect(BEDROCK_MODELS['amazon.ergo-1.0']).toBeUndefined()
    expect(BEDROCK_MODELS['eu.amazon.ergo-1.0']).toBeUndefined()
    expect(ergo().promptCache).toBeUndefined()
  })

  it('sends no reasoning_effort, since Pi gives Ergo no thinking levels', async () => {
    expect(ergo().thinkingLevelMap).toBeUndefined()
    expect((await sentBody('max')).additionalModelRequestFields).toBeUndefined()
    expect((await sentBody(undefined)).additionalModelRequestFields).toBeUndefined()
  })

  it('writes no cache points', async () => {
    const body = await sentBody('medium')
    expect(body.system).toEqual([{ text: 'You are a coding assistant.' }])
    expect(
      body.messages?.flatMap((message) => message.content).some((block) => block.cachePoint),
    ).toBe(false)
  })
})
