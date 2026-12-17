import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { ModelRuntime } from '@earendil-works/pi-coding-agent'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const probe = vi.hoisted(() => ({ failNext: false }))

vi.mock('@earendil-works/pi-coding-agent', async (importOriginal) => {
  const pi = await importOriginal<typeof import('@earendil-works/pi-coding-agent')>()
  return {
    ...pi,
    createAgentSession: async (...args: Parameters<typeof pi.createAgentSession>) => {
      if (probe.failNext) {
        probe.failNext = false
        throw new Error('createAgentSession changed')
      }
      return pi.createAgentSession(...args)
    },
  }
})

import {
  PI_ANTHROPIC_MODEL_IDS,
  PI_XAI_MODEL_IDS,
} from '@shared/__tests__/fixtures/pi-catalog-model-ids'
import { addOllamaToPiModels } from '../pi-models-config-ollama'
import { piDefaultModels } from '../pi-default-models'

/**
 * A contract test against the Pi build in the lockfile: the answers are Pi 1.10.0's own
 * `defaultModelPerProvider` entries. A Pi upgrade that changes them, or stops using them when a
 * Session starts with no model, fails here instead of turning on another model.
 */
let agentDir: string
let runtime: ModelRuntime

beforeAll(async () => {
  agentDir = await mkdtemp(path.join(tmpdir(), 'openwaggle-pi-defaults-'))
  await addOllamaToPiModels(['qwen3-coder:30b', 'gpt-oss:20b', 'llama4:8b'], agentDir)
  runtime = await ModelRuntime.create({
    authPath: path.join(agentDir, 'auth.json'),
    modelsPath: path.join(agentDir, 'models.json'),
    refreshOnCreate: false,
  })
})

afterAll(async () => {
  await rm(agentDir, { recursive: true, force: true })
})

describe('piDefaultModels', () => {
  it("keeps the renderer's onboarding fixtures to model ids Pi lists", () => {
    const ids = (provider: string) => runtime.getModels(provider).map((model) => model.id)

    expect(ids('anthropic')).toEqual(expect.arrayContaining(PI_ANTHROPIC_MODEL_IDS))
    expect(ids('xai')).toEqual(expect.arrayContaining(PI_XAI_MODEL_IDS))
  })

  it("reads Pi's own default model of each provider", async () => {
    const defaults = await piDefaultModels(runtime, agentDir, [
      'anthropic',
      'openai',
      'openai-codex',
      'github-copilot',
      'google',
      'openrouter',
      'xai',
    ])

    expect(Object.fromEntries(defaults)).toEqual({
      anthropic: 'claude-opus-5-5',
      openai: 'gpt-6.2-sol',
      'openai-codex': 'gpt-6.2-sol',
      'github-copilot': 'gpt-6.1-sol',
      google: 'gemini-4-argon',
      openrouter: 'moonshotai/kimi-k2.7-code',
      xai: 'grok-4.7',
    })
  })

  it('gives no default to a provider Pi has none for, rather than its first model', async () => {
    const defaults = await piDefaultModels(runtime, agentDir, ['ollama'])

    expect(defaults.has('ollama')).toBe(false)
  })

  it('gives no default to a provider with one model, whose only model is the answer either way', async () => {
    const single = path.join(agentDir, 'single')
    await addOllamaToPiModels(['coder-7b'], single)
    const singleRuntime = await ModelRuntime.create({
      authPath: path.join(single, 'auth.json'),
      modelsPath: path.join(single, 'models.json'),
      refreshOnCreate: false,
    })

    expect((await piDefaultModels(singleRuntime, single, ['ollama'])).has('ollama')).toBe(false)
  })

  it('skips a provider Pi does not list', async () => {
    const defaults = await piDefaultModels(runtime, agentDir, ['not-a-provider'])

    expect(defaults.size).toBe(0)
  })

  it('asks again after a probe that failed, instead of keeping no default', async () => {
    // The probe fails once, as a Pi upgrade that changed createAgentSession would.
    probe.failNext = true

    expect(await piDefaultModels(runtime, agentDir, ['deepseek'])).toEqual(new Map())
    expect((await piDefaultModels(runtime, agentDir, ['deepseek'])).get('deepseek')).toBeTypeOf(
      'string',
    )
  })

  it('leaves the runtime as it was', async () => {
    const available = runtime.getAvailableSnapshot()
    await piDefaultModels(runtime, agentDir, ['anthropic'])

    expect(runtime.getAvailableSnapshot()).toBe(available)
    expect(runtime.hasConfiguredAuth('anthropic')).toBe(false)
  })
})
