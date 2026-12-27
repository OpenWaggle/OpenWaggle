import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
  type AssistantMessage,
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
  InMemoryCredentialStore,
} from '@earendil-works/pi-ai'
import {
  createAgentSession,
  DefaultResourceLoader,
  type ExtensionFactory,
  ModelRuntime,
  SessionManager,
  SettingsManager,
} from '@earendil-works/pi-coding-agent'
import { classifyErrorMessage } from '@shared/domain/error-classifier'
import { isUsageLimitPauseLimit } from '../../../application/usage-limit-pause-request'
import { SupportedModelId } from '@shared/types/brand'
import { Type } from 'typebox'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  AgentKernelUsageLimitPause,
  UsageLimitPauseDecision,
} from '../../../ports/agent-kernel-usage-limit-pause'
import {
  createUsageLimitPauseExtension,
  type UsageLimitPauseExtensionOptions,
} from '../usage-limit-pause-extension'

const cleanups: (() => void)[] = []

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.()
})

const USAGE_LIMIT = 'You have hit your ChatGPT usage limit (plus plan). Try again in ~33 min.'
const RATE_LIMIT = '429 Too Many Requests - please try again later'

function failed(errorMessage: string) {
  return fauxAssistantMessage('', { stopReason: 'error', errorMessage })
}

function pauseDeciding(decision: UsageLimitPauseDecision) {
  const pause = {
    pauses: vi.fn((message: string) => isUsageLimitPauseLimit(classifyErrorMessage(message).code)),
    decide: vi.fn(() => Promise.resolve(decision)),
    endRun: vi.fn(),
  } satisfies AgentKernelUsageLimitPause
  return pause
}

/**
 * A real Pi session on the `limited` provider with a counting tool, the usage-limit pause installed,
 * and a second provider (`other`) the person can continue on.
 */
async function createSession(input: {
  readonly limited: Parameters<ReturnType<typeof fauxProvider>['setResponses']>[0]
  readonly other: Parameters<ReturnType<typeof fauxProvider>['setResponses']>[0]
  readonly pause: AgentKernelUsageLimitPause
  readonly otherReasoning?: boolean
  readonly defaultThinkingLevel?: 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh'
  readonly options?: UsageLimitPauseExtensionOptions
}) {
  const directory = mkdtempSync(path.join(tmpdir(), 'openwaggle-usage-limit-pause-'))
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }))
  const limited = fauxProvider({ provider: 'limited', models: [{ id: 'small' }] })
  const other = fauxProvider({
    provider: 'other',
    models: [{ id: 'big', ...(input.otherReasoning ? { reasoning: true } : {}) }],
  })
  const modelRuntime = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(),
    refreshOnCreate: false,
  })
  for (const faux of [limited, other]) {
    modelRuntime.registerNativeProvider(faux.provider)
    await modelRuntime.setRuntimeApiKey(faux.provider.id, `${faux.provider.id}-key`)
  }
  limited.setResponses(input.limited)
  other.setResponses(input.other)
  const toolRuns = { count: 0 }
  const countingTool: ExtensionFactory = (pi) => {
    pi.registerTool({
      name: 'count',
      label: 'count',
      description: 'Counts its calls.',
      parameters: Type.Object({}),
      execute: async () => {
        toolRuns.count += 1
        return { content: [{ type: 'text', text: `call ${String(toolRuns.count)}` }], details: {} }
      },
    })
  }
  const settingsManager = SettingsManager.inMemory({
    retry: { enabled: false },
    ...(input.defaultThinkingLevel === undefined
      ? {}
      : { defaultThinkingLevel: input.defaultThinkingLevel }),
  })
  const resourceLoader = new DefaultResourceLoader({
    cwd: directory,
    agentDir: directory,
    settingsManager,
    extensionFactories: [countingTool, createUsageLimitPauseExtension(input.pause, input.options)],
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
  })
  await resourceLoader.reload()
  const { session } = await createAgentSession({
    cwd: directory,
    agentDir: directory,
    model: limited.getModel(),
    modelRuntime,
    resourceLoader,
    sessionManager: SessionManager.inMemory(directory),
    settingsManager,
  })
  await session.bindExtensions({})
  cleanups.push(() => session.dispose())
  return { session, settingsManager, toolRuns, limited, other }
}

function lastAssistant(session: Awaited<ReturnType<typeof createSession>>['session']) {
  const messages = session.agent.state.messages.filter(
    (message): message is AssistantMessage => message.role === 'assistant',
  )
  return messages.at(-1)
}

function contextOmissions(session: Awaited<ReturnType<typeof createSession>>['session']) {
  return session.sessionManager
    .getBranch()
    .flatMap((entry) =>
      entry.type === 'context_edit' && entry.replacement === null ? [entry.targetId] : [],
    )
}

describe('usage-limit pause extension (ADR 0092)', () => {
  it('continues the same step on the picked model without running the tool call again', async () => {
    const pause = pauseDeciding({ kind: 'continue', model: SupportedModelId('other/big') })
    const { session, toolRuns } = await createSession({
      limited: [fauxAssistantMessage(fauxToolCall('count', {})), failed(USAGE_LIMIT)],
      other: [fauxAssistantMessage('done on other')],
      pause,
    })

    await session.prompt('Count once, then answer')

    expect(pause.decide).toHaveBeenCalledWith(
      expect.objectContaining({ errorMessage: USAGE_LIMIT, model: 'limited/small' }),
    )
    expect(toolRuns.count).toBe(1)
    expect(session.model?.provider).toBe('other')
    const answer = lastAssistant(session)
    expect(answer?.provider).toBe('other')
    expect(answer?.content).toEqual([expect.objectContaining({ text: 'done on other' })])
    // The failed response left the model's context, as Pi's own retry leaves it.
    expect(contextOmissions(session)).toHaveLength(1)
    expect(
      session.agent.state.messages.some(
        (message) => message.role === 'assistant' && message.stopReason === 'error',
      ),
    ).toBe(false)
    expect(pause.endRun).not.toHaveBeenCalled()
  })

  // #689: pi.setModel resets thinking level via _getThinkingLevelForModelSwitch, so setThinkingLevel
  // must run after it to override Pi's global defaultThinkingLevel without modifying that default.
  it('applies the chosen thinking level after setModel, overriding Pi defaultThinkingLevel', async () => {
    const observedReasoning: (string | undefined)[] = []
    const pause = pauseDeciding({
      kind: 'continue',
      model: SupportedModelId('other/big'),
      thinkingLevel: 'high',
    })
    const { session, settingsManager } = await createSession({
      limited: [failed(USAGE_LIMIT)],
      other: [
        (_context, options) => {
          observedReasoning.push(options?.reasoning)
          return fauxAssistantMessage('done on other at high')
        },
      ],
      pause,
      otherReasoning: true,
      defaultThinkingLevel: 'low',
    })

    await session.prompt('Answer carefully')

    expect(session.model?.provider).toBe('other')
    expect(session.thinkingLevel).toBe('high')
    expect(observedReasoning).toEqual(['high'])
    expect(settingsManager.getDefaultThinkingLevel()).toBe('low')
    expect(lastAssistant(session)?.content).toEqual([
      expect.objectContaining({ text: 'done on other at high' }),
    ])
  })

  it('retries the same step on the Run’s own model once the reset came', async () => {
    const pause = pauseDeciding({ kind: 'retry' })
    const { session, toolRuns, other } = await createSession({
      limited: [
        fauxAssistantMessage(fauxToolCall('count', {})),
        failed(USAGE_LIMIT),
        fauxAssistantMessage('done after reset'),
      ],
      other: [],
      pause,
    })

    await session.prompt('Count once, then answer')

    expect(toolRuns.count).toBe(1)
    expect(session.model?.provider).toBe('limited')
    expect(lastAssistant(session)?.content).toEqual([
      expect.objectContaining({ text: 'done after reset' }),
    ])
    expect(other.state.callCount).toBe(0)
  })

  it('lets a stopped Run settle on the limit’s error and says so', async () => {
    const pause = pauseDeciding({ kind: 'stop' })
    const { session, other } = await createSession({
      limited: [failed(USAGE_LIMIT)],
      other: [],
      pause,
    })

    await session.prompt('Answer')

    expect(pause.endRun).toHaveBeenCalledWith(USAGE_LIMIT)
    expect(lastAssistant(session)?.errorMessage).toBe(USAGE_LIMIT)
    expect(contextOmissions(session)).toEqual([])
    expect(other.state.callCount).toBe(0)
  })

  it("passes the reset the Run's rate-limit extension read for the failed response (#735)", async () => {
    const resetsAt = Date.parse('2026-12-26T12:59:17.345Z')
    const pause = pauseDeciding({ kind: 'stop' })
    const seen: AssistantMessage[] = []
    const { session } = await createSession({
      limited: [failed(USAGE_LIMIT)],
      other: [],
      pause,
      options: {
        resetsAtOf: (response) => {
          seen.push(response)
          return resetsAt
        },
      },
    })

    await session.prompt('Answer')

    expect(seen).toEqual([expect.objectContaining({ errorMessage: USAGE_LIMIT })])
    expect(pause.decide).toHaveBeenCalledWith(
      expect.objectContaining({ errorMessage: USAGE_LIMIT, resetsAt }),
    )
  })

  it('names no reset of its own when the headers named none', async () => {
    const pause = pauseDeciding({ kind: 'stop' })
    const { session } = await createSession({
      limited: [failed(USAGE_LIMIT)],
      other: [],
      pause,
      options: { resetsAtOf: () => undefined },
    })

    await session.prompt('Answer')

    expect(pause.decide).toHaveBeenCalledWith(
      expect.not.objectContaining({ resetsAt: expect.anything() }),
    )
  })

  it('never pauses a rate limit: Pi retries those itself', async () => {
    const pause = pauseDeciding({ kind: 'retry' })
    const { session } = await createSession({
      limited: [failed(RATE_LIMIT)],
      other: [],
      pause,
    })

    await session.prompt('Answer')

    expect(pause.pauses).toHaveBeenCalledWith(RATE_LIMIT)
    expect(pause.decide).not.toHaveBeenCalled()
    expect(lastAssistant(session)?.errorMessage).toBe(RATE_LIMIT)
  })
})
