import {
  type Context,
  getSupportedThinkingLevels,
  type Model,
  type ThinkingLevel,
} from '@earendil-works/pi-ai'
import { stream as streamBedrock } from '@earendil-works/pi-ai/api/bedrock-converse-stream'
import { AMAZON_BEDROCK_MODELS } from '@earendil-works/pi-ai/providers/amazon-bedrock.models'
import { normalizeContext } from '@earendil-works/pi-ai/utils/transcript'
import { describe, expect, it } from 'vitest'
import {
  BEDROCK_LOOPBACK_ENV as ENV,
  withBedrockServer as withServer,
} from './bedrock-loopback-server.test-utils'

/**
 * Pi 1.10.0 lists Amazon Ergo 1.0 itself, so the pi-ai patch no longer adds it or its thinking
 * levels: Ergo reads a nested `reasoning.effort`, and the flat `reasoning_effort` the 1.7.0 patch
 * sent was ignored (earendil-works/pi#12855). What OpenWaggle still owns for Ergo is the patched
 * Bedrock transport, which decides where cache points go: a model that is not Claude gets none by
 * default. AWS_BEDROCK_FORCE_CACHE gives it the system and conversation cache points, which share
 * one gate (`supportsPromptCaching`); only the tools cache point stays withheld, as the transport
 * writes it for Claude models alone (pi-bedrock-cache-points.unit.test.ts).
 */

const GLOBAL_ERGO = 'global.amazon.ergo-1.0'

/** Looked up by string, so a catalog without Ergo fails the test instead of the type check. */
const BEDROCK_MODELS: Readonly<Record<string, Model<'bedrock-converse-stream'> | undefined>> =
  AMAZON_BEDROCK_MODELS

/** A Converse content block, as far as this test reads it. */
interface ContentBlock {
  readonly text?: string
  readonly cachePoint?: unknown
}

interface ConverseBody {
  readonly additionalModelRequestFields?: unknown
  readonly messages?: readonly { readonly content: readonly ContentBlock[] }[]
  readonly system?: readonly ContentBlock[]
}

function parseBody(body: string) {
  const parsed: unknown = JSON.parse(body)
  if (typeof parsed !== 'object' || parsed === null) throw new Error('Not a JSON object')
  const converse: ConverseBody = parsed
  return converse
}

function ergo() {
  const model = BEDROCK_MODELS[GLOBAL_ERGO]
  if (!model) throw new Error(`${GLOBAL_ERGO} is not in the Bedrock catalog`)
  return model
}

function conversation() {
  const context: Context = {
    messages: [
      { role: 'system', content: 'You are a coding assistant.', timestamp: 0 },
      { role: 'user', content: 'hello', timestamp: 1 },
    ],
  }
  return context
}

/** The Converse request body Pi sends for Ergo with these stream options. */
async function sentBody(options: { cacheRetention?: 'long'; reasoning?: ThinkingLevel }) {
  return withServer(async (baseUrl, requests) => {
    await streamBedrock({ ...ergo(), baseUrl }, normalizeContext(conversation()), {
      region: 'eu-west-1',
      maxRetries: 0,
      env: ENV,
      ...options,
    }).result()
    return parseBody(requests[0]?.body ?? '{}')
  })
}

describe('Amazon Ergo on Bedrock', () => {
  // OpenWaggle shows what Pi shows. Pi's Ergo entries have no thinkingLevelMap, so it offers its
  // default levels and sends no effort for any of them. A Pi release that ships Ergo's map fails
  // this test: then check the levels it offers and what it sends (earendil-works/pi#12855).
  it("offers Pi's default levels and sends no effort for any of them", async () => {
    const levels = getSupportedThinkingLevels(ergo())
    expect(levels).toEqual(['off', 'minimal', 'low', 'medium', 'high'])
    for (const reasoning of levels.filter((level) => level !== 'off')) {
      const body = await sentBody({ reasoning })
      expect(body.additionalModelRequestFields).toBeUndefined()
      expect(JSON.stringify(body)).not.toMatch(/effort/u)
    }
  })

  it('writes no cache points, since the patched transport caches Claude only', async () => {
    const body = await sentBody({ cacheRetention: 'long' })
    expect(body.system).toEqual([{ text: 'You are a coding assistant.' }])
    expect(
      body.messages?.flatMap((message) => message.content).some((block) => block.cachePoint),
    ).toBe(false)
  })
})
