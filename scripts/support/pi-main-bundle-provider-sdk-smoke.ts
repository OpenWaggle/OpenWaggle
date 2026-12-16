/**
 * Model requests through Pi's provider SDKs inside a bundle built with OpenWaggle's main
 * configuration. The main build keeps each SDK in a file of its own beside the main bundle
 * (scripts/vite/main-lazy-modules.ts): Pi's import of the SDK resolves to a stand-in that requires
 * that file when Pi first needs the SDK. Only a bundle shows whether that works, so this sends a
 * prompt through a Pi session to an API of each SDK and of the OpenAI SDK's second class, at a
 * local server that streams the answer back, and checks the answer, the request header only that
 * SDK class sends, and that the SDK's file loaded for its first request and not before. One
 * Anthropic case answers with an API error first, which Pi handles only for the SDK's own error
 * class. Nothing leaves the machine. Not run: OpenRouter images and Vertex AI, which use the same
 * stand-ins. Amazon Bedrock has a smoke of its own (pi-main-bundle-bedrock-smoke.ts). Pi's request
 * code of each API, which reaches its SDK, is in a file of its own too
 * (pi-provider-apis-module-file.ts): it must load for the first request, not before.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { GOOGLE_GENAI_MODULE_FILE_NAME } from '../../src/main/adapters/pi/google-genai/google-genai-module-file'
import { OPENAI_MODULE_FILE_NAME } from '../../src/main/adapters/pi/openai/openai-module-file'
import { PI_PROVIDER_APIS_MODULE_FILE_NAME } from '../../src/main/adapters/pi/provider-apis/pi-provider-apis-module-file'
import { ANTHROPIC_CASE, ANTHROPIC_STRICT_TOOLS_CASE } from './pi-main-bundle-anthropic-smoke'

const loadPi = () => import('@earendil-works/pi-coding-agent')
type PiSdk = Awaited<ReturnType<typeof loadPi>>

const LOCALHOST = '127.0.0.1'
const HTTP_OK = 200
const HTTP_NOT_FOUND = 404
const SMOKE_CONTEXT_WINDOW = 100_000
const SMOKE_MAX_TOKENS = 1_000

/** An error response the local server sends instead of the answer. */
export interface ProviderSdkRejection {
  readonly status: number
  readonly headers: Readonly<Record<string, string>>
  readonly body: string
}

/** One SDK's path through Pi: its API, how the local server answers it, and its request header. */
export interface ProviderSdkCase {
  readonly fileName: string
  readonly provider: string
  readonly api: string
  /** The base URL's path on the local server; the SDK appends its API's path. */
  readonly basePath: string
  readonly answer: string
  /** Whether the server answers this request, which the SDK built. */
  readonly handles: (request: IncomingMessage) => boolean
  readonly stream: (response: ServerResponse, answer: string) => void
  /** A header only the SDK sends, so a request with it was built by the SDK. */
  readonly sdkHeader: (request: IncomingMessage) => boolean
  /** The model's `compat` in `models.json`, for a case that needs one. */
  readonly compat?: { readonly supportsStrictTools: boolean }
  /** An error the server answers this request with instead, for a case that needs one. */
  readonly rejects?: (request: IncomingMessage) => ProviderSdkRejection | undefined
  /** How many requests the case's prompt must send through its SDK, for a case that counts them. */
  readonly requests?: number
}

function chatCompletionChunk(delta: object, finishReason: string | null) {
  return `data: ${JSON.stringify({
    id: 'smoke',
    object: 'chat.completion.chunk',
    created: 1,
    model: 'smoke-gpt',
    choices: [{ index: 0, delta, finish_reason: finishReason }],
    ...(finishReason ? { usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 } } : {}),
  })}\n\n`
}

const OPENAI_CASE: ProviderSdkCase = {
  fileName: OPENAI_MODULE_FILE_NAME,
  provider: 'smoke-openai',
  api: 'openai-completions',
  basePath: '/openai/v1',
  answer: 'openai sdk streamed from the bundle',
  handles: (request) => request.url === '/openai/v1/chat/completions',
  stream: (response, answer) => {
    response.write(chatCompletionChunk({ role: 'assistant', content: '' }, null))
    for (const word of answer.split(/(?= )/u)) {
      response.write(chatCompletionChunk({ content: word }, null))
    }
    response.write(chatCompletionChunk({}, 'stop'))
    response.end('data: [DONE]\n\n')
  },
  // The OpenAI SDK's own headers (Stainless), which Pi does not set.
  sdkHeader: (request) => request.headers['x-stainless-lang'] === 'js',
}

/** The server-sent events of a Responses API stream that answers with one message. */
function responsesStream(answer: string) {
  const message = { type: 'message', id: 'msg_smoke', role: 'assistant' }
  const response = { id: 'resp_smoke', output: [] }
  return [
    { type: 'response.created', response: { ...response, status: 'in_progress' } },
    {
      type: 'response.output_item.added',
      output_index: 0,
      item: { ...message, status: 'in_progress', content: [] },
    },
    ...answer.split(/(?= )/u).map((delta) => ({
      type: 'response.output_text.delta',
      output_index: 0,
      item_id: message.id,
      content_index: 0,
      delta,
    })),
    {
      type: 'response.output_item.done',
      output_index: 0,
      item: {
        ...message,
        status: 'completed',
        content: [{ type: 'output_text', text: answer, annotations: [] }],
      },
    },
    {
      type: 'response.completed',
      response: {
        ...response,
        status: 'completed',
        usage: { input_tokens: 3, output_tokens: 2, total_tokens: 5 },
      },
    },
  ].map((event) => `data: ${JSON.stringify(event)}\n\n`)
}

/**
 * The SDK's second class, `AzureOpenAI`, and the Responses API, which Pi's compaction and its
 * OpenAI and ChatGPT models use too. The file is loaded by then.
 */
const AZURE_OPENAI_CASE: ProviderSdkCase = {
  fileName: OPENAI_MODULE_FILE_NAME,
  provider: 'smoke-azure',
  api: 'azure-openai-responses',
  basePath: '/azure/openai/v1',
  answer: 'azure openai sdk streamed from the bundle',
  handles: (request) => request.url?.startsWith('/azure/openai/v1/responses') === true,
  stream: (response, answer) => {
    for (const event of responsesStream(answer)) response.write(event)
    response.end()
  },
  // Only `AzureOpenAI` sends the key in `api-key`; `OpenAI` sends it as a bearer token.
  sdkHeader: (request) =>
    request.headers['x-stainless-lang'] === 'js' && request.headers['api-key'] === 'smoke-key',
}

/** One server-sent event of Gemini's `streamGenerateContent`: the next piece of the answer. */
function geminiChunk(text: string, finishReason?: string) {
  return `data: ${JSON.stringify({
    candidates: [
      {
        index: 0,
        content: { role: 'model', parts: [{ text }] },
        ...(finishReason ? { finishReason } : {}),
      },
    ],
    ...(finishReason
      ? { usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 2, totalTokenCount: 5 } }
      : {}),
  })}\n\n`
}

const GOOGLE_CASE: ProviderSdkCase = {
  fileName: GOOGLE_GENAI_MODULE_FILE_NAME,
  provider: 'smoke-google',
  api: 'google-generative-ai',
  basePath: '/google',
  answer: 'google sdk streamed from the bundle',
  handles: (request) =>
    request.url?.startsWith('/google/models/smoke-model:streamGenerateContent') === true,
  stream: (response, answer) => {
    const words = answer.split(/(?= )/u)
    words.forEach((word, index) => {
      response.write(geminiChunk(word, index === words.length - 1 ? 'STOP' : undefined))
    })
    response.end()
  },
  // The Google GenAI SDK names itself to Google's API in this header, which Pi does not set.
  sdkHeader: (request) =>
    String(request.headers['x-goog-api-client']).startsWith('google-genai-sdk/'),
}

const PROVIDER_SDK_CASES: readonly ProviderSdkCase[] = [
  OPENAI_CASE,
  AZURE_OPENAI_CASE,
  GOOGLE_CASE,
  ANTHROPIC_CASE,
  ANTHROPIC_STRICT_TOOLS_CASE,
]

function smokeFailure(message: string) {
  return new Error(`Pi main bundle smoke: ${message}`)
}

/** Whether this process required `fileName` from beside the bundle. */
function moduleFileLoaded(bundleDirectory: string, fileName: string) {
  const file = path.join(bundleDirectory, fileName)
  return Object.keys(createRequire(file).cache).some((loaded) => path.basename(loaded) === fileName)
}

/** A local server that streams each case's answer to the request its SDK sends, and records them. */
async function startProviderServer(cases: readonly ProviderSdkCase[]) {
  const received: { readonly url: string; readonly fromSdk: ProviderSdkCase | null }[] = []
  const server = createServer((request, response) => {
    request.resume()
    request.on('end', () => {
      const match = cases.find((candidate) => candidate.handles(request))
      received.push({
        url: request.url ?? '',
        fromSdk: match?.sdkHeader(request) ? match : null,
      })
      if (!match) {
        response.writeHead(HTTP_NOT_FOUND).end()
        return
      }
      const rejection = match.rejects?.(request)
      if (rejection) {
        response.writeHead(rejection.status, rejection.headers).end(rejection.body)
        return
      }
      response.writeHead(HTTP_OK, { 'content-type': 'text/event-stream' })
      match.stream(response, match.answer)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, LOCALHOST, resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw smokeFailure('the provider server has no port')
  return {
    origin: `http://${LOCALHOST}:${String((address satisfies AddressInfo).port)}`,
    received,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}

/** Pi's custom providers, one per case, as a user configures them in `models.json`. */
async function writeModels(modelsPath: string, origin: string) {
  await mkdir(path.dirname(modelsPath), { recursive: true })
  const providers = Object.fromEntries(
    PROVIDER_SDK_CASES.map((sdk) => [
      sdk.provider,
      {
        baseUrl: `${origin}${sdk.basePath}`,
        api: sdk.api,
        apiKey: 'smoke-key',
        models: [
          {
            id: 'smoke-model',
            contextWindow: SMOKE_CONTEXT_WINDOW,
            maxTokens: SMOKE_MAX_TOKENS,
            ...(sdk.compat ? { compat: sdk.compat } : {}),
          },
        ],
      },
    ]),
  )
  await writeFile(modelsPath, JSON.stringify({ providers }))
}

async function promptThrough(
  pi: PiSdk,
  workDirectory: string,
  agentDir: string,
  sdk: ProviderSdkCase,
) {
  const modelRuntime = await pi.ModelRuntime.create({
    authPath: path.join(agentDir, 'auth.json'),
    modelsPath: path.join(agentDir, 'models.json'),
  })
  const model = modelRuntime.getModel(sdk.provider, 'smoke-model')
  if (!model) {
    throw smokeFailure(`Pi has no ${sdk.provider} model: ${String(modelRuntime.getError())}`)
  }
  const settingsManager = pi.SettingsManager.inMemory()
  const resourceLoader = new pi.DefaultResourceLoader({
    cwd: workDirectory,
    agentDir,
    settingsManager,
    noExtensions: true,
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
  })
  await resourceLoader.reload()
  const { session } = await pi.createAgentSession({
    cwd: workDirectory,
    agentDir,
    model,
    resourceLoader,
    settingsManager,
    sessionManager: pi.SessionManager.inMemory(workDirectory),
    modelRuntime,
  })
  try {
    await session.prompt('Answer the smoke test.')
    const last = session.agent.state.messages.at(-1)
    const failure = last?.role === 'assistant' ? last.errorMessage : undefined
    return { text: session.getLastAssistantText(), failure }
  } finally {
    session.dispose()
  }
}

export async function checkBundledProviderSdks(
  pi: PiSdk,
  workDirectory: string,
  bundleDirectory: string,
) {
  const server = await startProviderServer(PROVIDER_SDK_CASES)
  const agentDir = path.join(workDirectory, 'provider-sdk-agent')
  const results: string[] = []
  const requested = new Set<string>()
  try {
    await writeModels(path.join(agentDir, 'models.json'), server.origin)
    if (moduleFileLoaded(bundleDirectory, PI_PROVIDER_APIS_MODULE_FILE_NAME)) {
      throw smokeFailure(`${PI_PROVIDER_APIS_MODULE_FILE_NAME} loaded before any model request`)
    }
    for (const sdk of PROVIDER_SDK_CASES) {
      // The first case of a file also shows that nothing before it loaded the file.
      if (!requested.has(sdk.fileName) && moduleFileLoaded(bundleDirectory, sdk.fileName)) {
        throw smokeFailure(`${sdk.fileName} loaded before any ${sdk.api} request`)
      }
      requested.add(sdk.fileName)
      const { text, failure } = await promptThrough(pi, workDirectory, agentDir, sdk)
      if (text !== sdk.answer) {
        const urls = server.received.map((request) => request.url).join(', ') || 'nothing'
        throw smokeFailure(
          `${sdk.api} answered ${String(text)} (${String(failure)}); the server received ${urls}`,
        )
      }
      if (!server.received.some((request) => request.fromSdk === sdk)) {
        throw smokeFailure(`no ${sdk.api} request carried the SDK's own header`)
      }
      const requests = server.received.filter((request) => request.fromSdk === sdk).length
      if (sdk.requests !== undefined && requests !== sdk.requests) {
        throw smokeFailure(`${sdk.provider} sent ${String(requests)} requests through its SDK`)
      }
      for (const fileName of [sdk.fileName, PI_PROVIDER_APIS_MODULE_FILE_NAME]) {
        if (!moduleFileLoaded(bundleDirectory, fileName)) {
          throw smokeFailure(`Pi answered through ${sdk.api} without ${fileName}`)
        }
      }
      results.push(`${sdk.api} through ${sdk.fileName}: ${text}`)
    }
    return results.join('; ')
  } finally {
    await server.close()
  }
}
