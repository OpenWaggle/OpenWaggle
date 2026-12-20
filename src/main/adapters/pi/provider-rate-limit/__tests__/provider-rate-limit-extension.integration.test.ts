import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { type AssistantMessage, InMemoryCredentialStore } from '@earendil-works/pi-ai'
import {
  type AgentSessionEvent,
  createAgentSession,
  DefaultResourceLoader,
  ModelRuntime,
  SessionManager,
  SettingsManager,
} from '@earendil-works/pi-coding-agent'
import type { AgentTransportEvent } from '@shared/types/stream'
import { afterEach, describe, expect, it } from 'vitest'
import { temporaryTestDirectory } from '../../../../test-support/temporary-test-directory'
import {
  createProviderBackoffs,
  type ProviderBackoffs,
  providerConnectionKey,
} from '../provider-backoff'
import {
  type AnthropicResponseUsage,
  createAnthropicResponseUsage,
} from '../../provider-usage/anthropic-usage'
import { createRunProviderRateLimits } from '../provider-rate-limit-extension'

/** How far a timer may fire early, measured by `Date.now()`, before a wait counts as cut short. */
const TIMER_SLACK_MS = 30
const SHORT_WAIT_MS = 600
/** Long enough for the status row, which skips a wait under a second. */
const SHOWN_WAIT_MS = 1500

type Reply = (response: ServerResponse) => void

const servers: Server[] = []
const sessions: { dispose: () => void }[] = []
afterEach(async () => {
  for (const session of sessions.splice(0)) session.dispose()
  await Promise.all(servers.splice(0).map((server) => new Promise((done) => server.close(done))))
})

function answer(text: string, headers: Record<string, string> = {}) {
  const reply: Reply = (response) => {
    const chunk = (delta: object, finish: string | null) =>
      `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'echo', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`
    response.writeHead(200, { 'content-type': 'text/event-stream', ...headers })
    response.write(chunk({ role: 'assistant', content: text }, null))
    response.write(chunk({}, 'stop'))
    response.end('data: [DONE]\n\n')
  }
  return reply
}

function tooManyRequests(
  headers: Record<string, string>,
  message = 'Rate limit reached for requests',
  type = 'rate_limit_error',
) {
  const reply: Reply = (response) => {
    response.writeHead(429, { 'content-type': 'application/json', ...headers })
    response.end(JSON.stringify({ error: { message, type, code: type } }))
  }
  return reply
}

async function drain(request: IncomingMessage) {
  for await (const _chunk of request) {
    // The request body is not needed.
  }
}

/** An OpenAI-compatible provider that answers each request with the next reply. */
async function provider(replies: readonly Reply[]) {
  const pending = [...replies]
  const requestTimes: number[] = []
  const server = createServer((request, response) => {
    requestTimes.push(Date.now())
    void drain(request).then(() => (pending.shift() ?? answer('unexpected'))(response))
  })
  servers.push(server)
  await new Promise<void>((listening) => server.listen(0, '127.0.0.1', listening))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Expected a TCP address')
  return { baseUrl: `http://127.0.0.1:${String(address.port)}/v1`, requestTimes }
}

/** One Run's Pi session on `providerId` at `baseUrl`, with Pi's retry on and the extension. */
async function piRun(input: {
  readonly providerId: string
  readonly baseUrl: string
  readonly backoffs: ProviderBackoffs
  readonly retryEnabled?: boolean
  readonly responseUsage?: AnthropicResponseUsage
}) {
  const directory = await temporaryTestDirectory('ow-rate-limit-')
  const modelRuntime = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(),
    refreshOnCreate: false,
  })
  modelRuntime.registerProvider(input.providerId, {
    name: `${input.providerId} AI`,
    baseUrl: input.baseUrl,
    apiKey: 'test-key',
    api: 'openai-completions',
    models: [
      {
        id: 'echo',
        name: 'Echo',
        reasoning: false,
        input: ['text'],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: 8000,
        maxTokens: 400,
      },
    ],
  })
  const model = modelRuntime.getModel(input.providerId, 'echo')
  if (!model) throw new Error('The test provider has no echo model.')
  const transport: AgentTransportEvent[] = []
  const rateLimits = createRunProviderRateLimits({
    onEvent: (event) => transport.push(event),
    backoffs: input.backoffs,
    ...(input.responseUsage ? { responseUsage: input.responseUsage } : {}),
    formatResetTime: () => '14:32',
  })
  const settingsManager = SettingsManager.inMemory({
    retry: { enabled: input.retryEnabled ?? true, maxRetries: 2, baseDelayMs: 1 },
  })
  const resourceLoader = new DefaultResourceLoader({
    cwd: directory,
    agentDir: directory,
    settingsManager,
    extensionFactories: [rateLimits.extension],
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
  })
  await resourceLoader.reload()
  const { session } = await createAgentSession({
    cwd: directory,
    agentDir: directory,
    model,
    modelRuntime,
    resourceLoader,
    sessionManager: SessionManager.inMemory(directory),
    settingsManager,
    noTools: 'all',
  })
  sessions.push(session)
  rateLimits.attach(() => settingsManager)
  const retries: { readonly delayMs: number; readonly rateLimitedBy: string | undefined }[] = []
  session.subscribe((event: AgentSessionEvent) => {
    if (event.type === 'auto_retry_start') {
      retries.push({ delayMs: event.delayMs, rateLimitedBy: rateLimits.retryRateLimitedBy() })
    }
  })
  await session.bindExtensions({})
  const lastReply = () =>
    session.messages.findLast(
      (message): message is AssistantMessage => message.role === 'assistant',
    )
  return { session, settingsManager, transport, retries, lastReply, model }
}

async function until(condition: () => boolean) {
  while (!condition()) await new Promise((resolve) => setTimeout(resolve, 5))
}

describe('a provider rate limit in a Run (#511)', () => {
  it("waits the provider's Retry-After before Pi's retry, then restores Pi's delay", async () => {
    const backend = await provider([
      tooManyRequests({ 'retry-after': String(SHORT_WAIT_MS / 1000) }),
      answer('done'),
    ])
    const run = await piRun({
      providerId: 'limited',
      baseUrl: backend.baseUrl,
      backoffs: createProviderBackoffs(),
    })

    await run.session.prompt('hello')

    expect(backend.requestTimes).toHaveLength(2)
    const [first = 0, second = 0] = backend.requestTimes
    expect(second - first).toBeGreaterThanOrEqual(SHORT_WAIT_MS - TIMER_SLACK_MS)
    expect(run.retries).toEqual([{ delayMs: expect.any(Number), rateLimitedBy: 'limited AI' }])
    expect(run.retries[0]?.delayMs).toBeGreaterThan(SHORT_WAIT_MS - TIMER_SLACK_MS)
    expect(run.lastReply()?.stopReason).toBe('stop')
    expect(run.settingsManager.getRetrySettings()).toMatchObject({ maxRetries: 2, baseDelayMs: 1 })
  })

  it("records an Anthropic reply's rate-limit headers for the Summary's Usage section", async () => {
    const backend = await provider([
      answer('done', {
        'anthropic-ratelimit-requests-limit': '50',
        'anthropic-ratelimit-requests-remaining': '10',
      }),
    ])
    const responseUsage = createAnthropicResponseUsage()
    const run = await piRun({
      providerId: 'anthropic',
      baseUrl: backend.baseUrl,
      backoffs: createProviderBackoffs(),
      responseUsage,
    })

    await run.session.prompt('hello')

    expect(responseUsage.latest()?.windows).toEqual([
      expect.objectContaining({ id: 'requests', usedPercent: 80, detail: '10 of 50 left' }),
    ])
  })

  it('does not retry a wait over the cap and tells the person when to try again', async () => {
    const backend = await provider([tooManyRequests({ 'retry-after': '3600' }), answer('never')])
    const backoffs = createProviderBackoffs()
    const run = await piRun({ providerId: 'limited', baseUrl: backend.baseUrl, backoffs })

    await run.session.prompt('hello')

    expect(backend.requestTimes).toHaveLength(1)
    expect(run.retries).toEqual([])
    expect(run.lastReply()?.errorMessage).toContain(
      'Rate limited by limited AI: try again in ~60 min (at 14:32).',
    )
    // Other Runs are not held for an hour: they get the provider's own answer.
    expect(backoffs.remaining(providerConnectionKey(run.model))).toBeUndefined()
  })

  it('with Pi retry turned off, says when to try again without naming the cap', async () => {
    const backend = await provider([tooManyRequests({ 'retry-after': '3600' })])
    const run = await piRun({
      providerId: 'limited',
      baseUrl: backend.baseUrl,
      backoffs: createProviderBackoffs(),
      retryEnabled: false,
    })

    await run.session.prompt('hello')

    const error = run.lastReply()?.errorMessage
    expect(error).toContain('Rate limited by limited AI: try again in ~60 min (at 14:32).')
    expect(error).not.toContain('OpenWaggle retries a rate limit')
  })

  it('never retries a usage limit or credits, whatever wait the provider names', async () => {
    const backend = await provider([
      tooManyRequests(
        { 'retry-after': '1' },
        'Monthly usage limit reached. Your quota exceeded its allowance.',
        'insufficient_quota',
      ),
      answer('never'),
    ])
    const backoffs = createProviderBackoffs()
    const run = await piRun({ providerId: 'limited', baseUrl: backend.baseUrl, backoffs })

    await run.session.prompt('hello')

    expect(backend.requestTimes).toHaveLength(1)
    expect(run.retries).toEqual([])
    expect(run.lastReply()?.errorMessage).not.toContain('Rate limited by')
    expect(backoffs.remaining(providerConnectionKey(run.model))).toBeUndefined()
  })

  it('holds another Run on the same provider until the wait is over, not one on another', async () => {
    const backoffs = createProviderBackoffs()
    const limited = await provider([
      tooManyRequests({ 'retry-after-ms': String(SHOWN_WAIT_MS) }),
      answer('first, retried'),
      answer('second'),
    ])
    const other = await provider([answer('other')])
    const first = await piRun({ providerId: 'limited', baseUrl: limited.baseUrl, backoffs })
    const second = await piRun({ providerId: 'limited', baseUrl: limited.baseUrl, backoffs })
    const elsewhere = await piRun({ providerId: 'other', baseUrl: other.baseUrl, backoffs })

    const firstRun = first.session.prompt('first')
    await until(() => backoffs.remaining(providerConnectionKey(first.model)) !== undefined)
    const deadline =
      Date.now() + (backoffs.remaining(providerConnectionKey(first.model))?.remainingMs ?? 0)
    await Promise.all([
      firstRun,
      second.session.prompt('second'),
      elsewhere.session.prompt('other'),
    ])

    expect(limited.requestTimes).toHaveLength(3)
    for (const time of limited.requestTimes.slice(1)) {
      expect(time).toBeGreaterThanOrEqual(deadline - TIMER_SLACK_MS)
    }
    expect(other.requestTimes[0]).toBeLessThan(deadline - TIMER_SLACK_MS)
    expect(second.transport.map((event) => event.type)).toEqual([
      'auto_retry_start',
      'auto_retry_end',
    ])
    expect(second.transport[0]).toMatchObject({ attempt: 0, rateLimitedBy: 'limited AI' })
    expect(second.transport[1]).toMatchObject({ success: true, attempt: 0 })
    expect(elsewhere.transport).toEqual([])
    expect(second.lastReply()?.stopReason).toBe('stop')
  })

  it('stops waiting when the Run is stopped', async () => {
    const backoffs = createProviderBackoffs()
    const backend = await provider([answer('never waited for')])
    const run = await piRun({ providerId: 'limited', baseUrl: backend.baseUrl, backoffs })
    backoffs.note(providerConnectionKey(run.model), 60_000, 'limited AI')

    const started = Date.now()
    const prompt = run.session.prompt('hello')
    await until(() => run.transport.length > 0)
    await run.session.abort()
    await prompt

    expect(Date.now() - started).toBeLessThan(SHORT_WAIT_MS * 10)
    expect(run.transport.at(-1)).toMatchObject({ type: 'auto_retry_end', cancelled: true })
    expect(run.lastReply()?.stopReason).toBe('aborted')
  })
})
