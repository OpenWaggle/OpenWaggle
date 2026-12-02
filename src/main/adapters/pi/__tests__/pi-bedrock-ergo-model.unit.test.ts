import { readFileSync } from 'node:fs'
import path from 'node:path'
import { type Context, getSupportedThinkingLevels, type Model } from '@earendil-works/pi-ai'
import { stream as streamBedrock } from '@earendil-works/pi-ai/api/bedrock-converse-stream'
import { AMAZON_BEDROCK_MODELS } from '@earendil-works/pi-ai/providers/amazon-bedrock.models'
import { normalizeContext } from '@earendil-works/pi-ai/utils/transcript'
import { describe, expect, it } from 'vitest'
import {
  BEDROCK_LOOPBACK_ENV as ENV,
  withBedrockServer as withServer,
} from './bedrock-loopback-server.test-utils'

/**
 * Amazon Ergo 1.0 reached Bedrock before Pi's catalog, so the pi-ai patch adds its cross-Region
 * inference profiles to the Bedrock catalog. Bedrock has no in-Region or EU profile for it
 * (December 2026). When a Pi release ships Ergo, its own entries replace these.
 */

const GLOBAL_ERGO = 'global.amazon.ergo-1.0'
const US_ERGO = 'us.amazon.ergo-1.0'

/** The patch adds IDs the generated catalog type does not name, so look them up by string. */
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

/** Pi's own generated Bedrock catalog, before the patch adds anything to it. */
const PI_BEDROCK_CATALOG = path.resolve(
  'node_modules/@earendil-works/pi-ai/dist/providers/data/amazon-bedrock.json',
)

describe('Amazon Ergo on Bedrock', () => {
  // TODO: this fails on the Pi bump that ships Ergo. Then delete the Ergo workaround from the
  // pi-ai patch (amazon-bedrock.models.js) and this file, and use the model through Pi.
  it('Pi does not list Amazon Ergo yet', () => {
    const catalog = readFileSync(PI_BEDROCK_CATALOG, 'utf8')
    expect(catalog).not.toContain('amazon.ergo-1.0')
  })

  it('lists the Global and US inference profiles with the model card limits and prices', () => {
    expect(ergo(GLOBAL_ERGO)).toMatchObject({
      name: 'Ergo 1.0 (Global)',
      api: 'bedrock-converse-stream',
      provider: 'amazon-bedrock',
      reasoning: true,
      input: ['text'],
      contextWindow: 1_000_000,
      maxTokens: 131_072,
      cost: { input: 1, output: 3, cacheRead: 0.03, cacheWrite: 1.25 },
    })
    expect(ergo(US_ERGO)).toMatchObject({
      name: 'Ergo 1.0 (US)',
      cost: { input: 1.1, output: 3.3, cacheRead: 0.033, cacheWrite: 1.375 },
    })
    expect(BEDROCK_MODELS['amazon.ergo-1.0']).toBeUndefined()
    expect(BEDROCK_MODELS['eu.amazon.ergo-1.0']).toBeUndefined()
  })

  it('offers low through max and hides off, which Bedrock refuses', () => {
    expect(getSupportedThinkingLevels(ergo())).toEqual(['low', 'medium', 'high', 'xhigh', 'max'])
  })

  it('sends the thinking level as a flat reasoning_effort', async () => {
    expect((await sentBody('low')).additionalModelRequestFields).toEqual({
      reasoning_effort: 'low',
    })
    expect((await sentBody('max')).additionalModelRequestFields).toEqual({
      reasoning_effort: 'max',
    })
    expect((await sentBody(undefined)).additionalModelRequestFields).toBeUndefined()
  })

  it('does not replay reasoning or write Claude cache points', async () => {
    const body = await sentBody('medium')
    const assistant = body.messages?.[1]?.content ?? []
    expect(assistant).toEqual([{ text: 'Hello.' }])
    expect(body.system).toEqual([{ text: 'You are a coding assistant.' }])
  })
})
