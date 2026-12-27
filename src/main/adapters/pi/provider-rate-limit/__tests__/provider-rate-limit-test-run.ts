/**
 * A real Pi session against a local OpenAI-compatible HTTP provider, for the rate-limit extension's
 * integration tests: faux providers never send headers or call `onPayload` (#511, #735).
 */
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
import { classifyErrorMessage } from '@shared/domain/error-classifier'
import type { AgentTransportEvent } from '@shared/types/stream'
import { type Mock, vi } from 'vitest'
import { isUsageLimitPauseLimit } from '../../../../application/usage-limit-pause-request'
import type {
  AgentKernelUsageLimitPause,
  UsageLimitPauseDecision,
} from '../../../../ports/agent-kernel-usage-limit-pause'
import { temporaryTestDirectory } from '../../../../test-support/temporary-test-directory'
import { createUsageLimitPauseExtension } from '../../usage-limit-pause-extension'
import type { AnthropicResponseUsage } from '../../provider-usage/anthropic-usage'
import type { ProviderBackoffs } from '../provider-backoff'
import { createRunProviderRateLimits } from '../provider-rate-limit-extension'

type Reply = (response: ServerResponse) => void

const servers: Server[] = []
const sessions: { dispose: () => void }[] = []

/** Disposes the test's sessions and closes its providers; each test file calls it after each test. */
export async function closeTestRuns() {
  for (const session of sessions.splice(0)) session.dispose()
  await Promise.all(servers.splice(0).map((server) => new Promise((done) => server.close(done))))
}

export function answer(text: string, headers: Record<string, string> = {}) {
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

export function tooManyRequests(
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
export async function provider(replies: readonly Reply[]) {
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

/** A usage-limit pause that answers `decision`, with each of its calls recorded. */
interface RecordedUsageLimitPause {
  readonly pauses: Mock<AgentKernelUsageLimitPause['pauses']>
  readonly decide: Mock<AgentKernelUsageLimitPause['decide']>
  readonly endRun: Mock<AgentKernelUsageLimitPause['endRun']>
}

export function pauseDeciding(decision: UsageLimitPauseDecision) {
  const pause: RecordedUsageLimitPause = {
    pauses: vi.fn((message: string) => isUsageLimitPauseLimit(classifyErrorMessage(message).code)),
    decide: vi.fn(() => Promise.resolve(decision)),
    endRun: vi.fn(),
  }
  return pause
}

/**
 * One Run's Pi session on `providerId` at `baseUrl`, with Pi's retry on and the extension, and,
 * as a classic Run has, the usage-limit pause reading the extension's resets when `pause` is given.
 */
export async function piRun(input: {
  readonly providerId: string
  readonly baseUrl: string
  readonly backoffs: ProviderBackoffs
  readonly retryEnabled?: boolean
  readonly responseUsage?: AnthropicResponseUsage
  readonly pause?: AgentKernelUsageLimitPause
  readonly now?: () => number
  readonly logger?: { readonly warn: (message: string, data?: object) => void }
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
    ...(input.now ? { now: input.now } : {}),
    logger: input.logger ?? { warn: () => undefined },
    formatResetTime: () => '14:32',
  })
  const settingsManager = SettingsManager.inMemory({
    retry: { enabled: input.retryEnabled ?? true, maxRetries: 2, baseDelayMs: 1 },
  })
  const resourceLoader = new DefaultResourceLoader({
    cwd: directory,
    agentDir: directory,
    settingsManager,
    extensionFactories: [
      ...(input.pause
        ? [createUsageLimitPauseExtension(input.pause, { resetsAtOf: rateLimits.resetsAtOf })]
        : []),
      rateLimits.extension,
    ],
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

export async function until(condition: () => boolean) {
  while (!condition()) await new Promise((resolve) => setTimeout(resolve, 5))
}
