/**
 * Amazon Bedrock requests through a bundle built with OpenWaggle's main configuration. The app
 * registers a loader for Pi's Bedrock Converse module (pi-bundled-bedrock.ts), which the main build
 * inlines, and the module's imports of the AWS SDK and the proxy agents resolve to a stand-in that
 * requires aws-sdk-module.js, the file the main build emits beside the bundle
 * (scripts/vite/anthropic-bedrock-lazy-modules.ts). Only a bundle shows whether that works, so this
 * registers the loader as the app does and sends Pi's Bedrock requests, with test credentials and
 * the endpoint set to local servers that answer in AWS's event-stream framing, and checks that the
 * file loaded for the first request and not before. Nothing leaves the machine: the proxy is local
 * too, and the credential chain reads only the files this writes, with the instance metadata
 * service turned off.
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { createServer as createHttpServer, type IncomingHttpHeaders } from 'node:http'
import { createServer as createHttp2Server } from 'node:http2'
import type { AddressInfo } from 'node:net'
import { createRequire } from 'node:module'
import path from 'node:path'
import type { Readable } from 'node:stream'
import { AWS_SDK_MODULE_FILE_NAME } from '../../src/main/adapters/pi/aws-sdk/aws-sdk-module-file'
import { registerPiBundledBedrockProvider } from '../../src/main/adapters/pi/pi-bundled-bedrock'
import {
  bedrockAnswerFrames,
  bedrockSmokeContext,
  type BedrockReply,
  rejection,
} from './pi-main-bundle-bedrock-smoke-frames'

const loadPiAi = () => import('@earendil-works/pi-ai/compat')
const loadBedrockModels = () => import('@earendil-works/pi-ai/providers/amazon-bedrock.models')
type PiAi = Awaited<ReturnType<typeof loadPiAi>>

const LOCALHOST = '127.0.0.1'
const HTTP_OK = 200
const HTTP_FORBIDDEN = 403
const HTTP_BAD_REQUEST = 400
const REGION = 'eu-west-1'
const STATIC_KEY_ID = 'AKIDSMOKESTATIC'
const PROFILE_KEY_ID = 'AKIDSMOKEPROFILE'
const MODEL_ID = 'eu.anthropic.claude-haiku-4-5-20251001-v1:0'

interface RecordedRequest {
  readonly url: string
  readonly authorization: string
  readonly body: string
}

function smokeFailure(message: string) {
  return new Error(`Pi main bundle smoke: ${message}`)
}

function moduleFileLoaded(bundleDirectory: string) {
  const file = path.join(bundleDirectory, AWS_SDK_MODULE_FILE_NAME)
  return Object.keys(createRequire(file).cache).some(
    (loaded) => path.basename(loaded) === AWS_SDK_MODULE_FILE_NAME,
  )
}

/**
 * One handler behind an HTTP/2 server, which Pi's Bedrock client uses by default, and an HTTP/1.1
 * one, which also serves as the proxy. It answers each request with the next queued reply, or the
 * answer.
 */
function bedrockHandler(answer: string) {
  const requests: RecordedRequest[] = []
  const replies: BedrockReply[] = []
  const handle = (
    request: Readable,
    head: { readonly url: string; readonly headers: IncomingHttpHeaders },
    send: (reply: BedrockReply) => void,
  ) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => {
      requests.push({
        url: head.url,
        authorization: head.headers.authorization ?? '',
        body: Buffer.concat(chunks).toString(),
      })
      send(
        replies.shift() ?? {
          status: HTTP_OK,
          headers: { 'content-type': 'application/vnd.amazon.eventstream' },
          body: bedrockAnswerFrames(answer),
        },
      )
    })
  }
  return { requests, replies, handle }
}

async function listen(server: { listen: (port: number, host: string, done: () => void) => void }) {
  await new Promise<void>((resolve) => server.listen(0, LOCALHOST, resolve))
}

function originOf(address: AddressInfo | string | null) {
  if (!address || typeof address === 'string') throw smokeFailure('a Bedrock server has no port')
  return `http://${LOCALHOST}:${String(address.port)}`
}

async function startBedrockServers(answer: string) {
  const handler = bedrockHandler(answer)
  const http2 = createHttp2Server((request, response) => {
    handler.handle(request, { url: request.url, headers: request.headers }, (reply) =>
      response.writeHead(reply.status, reply.headers).end(reply.body),
    )
  })
  const http1 = createHttpServer((request, response) => {
    handler.handle(request, { url: request.url ?? '', headers: request.headers }, (reply) =>
      response.writeHead(reply.status, reply.headers).end(reply.body),
    )
  })
  await Promise.all([listen(http2), listen(http1)])
  return {
    ...handler,
    http2Origin: originOf(http2.address()),
    http1Origin: originOf(http1.address()),
    close: async () => {
      http1.closeAllConnections()
      await Promise.all([
        new Promise<void>((resolve) => http2.close(() => resolve())),
        new Promise<void>((resolve) => http1.close(() => resolve())),
      ])
    },
  }
}

type BedrockServers = Awaited<ReturnType<typeof startBedrockServers>>

/** Static keys and a region, as a user's environment gives them, with no proxy for this machine. */
const STATIC_ENV = {
  AWS_ACCESS_KEY_ID: STATIC_KEY_ID,
  AWS_SECRET_ACCESS_KEY: 'smoke-static-secret',
  AWS_REGION: REGION,
  NO_PROXY: LOCALHOST,
  no_proxy: LOCALHOST,
}

async function answerText(stream: ReturnType<PiAi['stream']>) {
  const message = await stream.result()
  const text = message.content.flatMap((block) => (block.type === 'text' ? [block.text] : []))
  return { text: text.join(''), failure: message.errorMessage }
}

/** Runs `send` and checks it answered with `answer` in `requests` requests, each of them seen. */
async function expectAnswer(
  servers: BedrockServers,
  label: string,
  requests: number,
  send: () => Promise<{ readonly text: string; readonly failure: string | undefined }>,
) {
  const before = servers.requests.length
  const { text, failure } = await send()
  const sent = servers.requests.slice(before)
  if (text !== SMOKE_ANSWER || sent.length !== requests) {
    throw smokeFailure(
      `Bedrock ${label} answered ${JSON.stringify(text)} (${String(failure)}) after ` +
        `${String(sent.length)} requests to ${sent.map((request) => request.url).join(', ')}`,
    )
  }
  return sent
}

const SMOKE_ANSWER = 'bedrock answered through the aws sdk module'

function expectSigned(request: RecordedRequest | undefined, keyId: string) {
  const scope = `Credential=${keyId}/`
  const authorization = request?.authorization ?? ''
  if (
    !authorization.includes(scope) ||
    !authorization.includes(`/${REGION}/bedrock/aws4_request`)
  ) {
    throw smokeFailure(`a Bedrock request was not signed with ${keyId}: ${authorization}`)
  }
}

/** Writes a profile's keys where the credential chain reads them, and points it there alone. */
async function useSharedCredentialFiles(workDirectory: string) {
  const directory = path.join(workDirectory, 'aws')
  await mkdir(directory, { recursive: true })
  const credentials = path.join(directory, 'credentials')
  const config = path.join(directory, 'config')
  await writeFile(
    credentials,
    `[smoke]\naws_access_key_id = ${PROFILE_KEY_ID}\naws_secret_access_key = smoke-profile-secret\n`,
  )
  await writeFile(config, `[profile smoke]\nregion = ${REGION}\n`)
  const saved = {
    AWS_SHARED_CREDENTIALS_FILE: process.env.AWS_SHARED_CREDENTIALS_FILE,
    AWS_CONFIG_FILE: process.env.AWS_CONFIG_FILE,
    AWS_EC2_METADATA_DISABLED: process.env.AWS_EC2_METADATA_DISABLED,
  }
  process.env.AWS_SHARED_CREDENTIALS_FILE = credentials
  process.env.AWS_CONFIG_FILE = config
  process.env.AWS_EC2_METADATA_DISABLED = 'true'
  return () => {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) Reflect.deleteProperty(process.env, name)
      else process.env[name] = value
    }
  }
}

export async function checkBundledBedrock(workDirectory: string, bundleDirectory: string) {
  // As the app's runtime does when it starts: registering loads nothing, then or once the imports
  // it could have started settle.
  registerPiBundledBedrockProvider()
  await new Promise<void>((resolve) => setImmediate(resolve))
  if (moduleFileLoaded(bundleDirectory)) {
    throw smokeFailure(`${AWS_SDK_MODULE_FILE_NAME} loaded before any Bedrock request`)
  }
  const [piAi, { AMAZON_BEDROCK_MODELS }] = await Promise.all([loadPiAi(), loadBedrockModels()])
  const catalogModel = AMAZON_BEDROCK_MODELS[MODEL_ID]
  const servers = await startBedrockServers(SMOKE_ANSWER)
  const http2Model = { ...catalogModel, baseUrl: servers.http2Origin }
  const results: string[] = []
  try {
    results.push(await checkStaticKeys(piAi, servers, http2Model, bundleDirectory))
    results.push(await checkStrictToolsRetry(piAi, servers, http2Model))
    results.push(await checkExpiredCredentialRetry(piAi, servers, http2Model))
    const restore = await useSharedCredentialFiles(workDirectory)
    try {
      results.push(await checkProfileThroughProxy(piAi, servers, catalogModel))
    } finally {
      restore()
    }
    return results.join('; ')
  } finally {
    await servers.close()
  }
}

type BedrockModel = Parameters<PiAi['stream']>[0]

/** HTTP/2, static keys, and a context that reads the SDK's enums: an image, a tool result, cache points. */
async function checkStaticKeys(
  piAi: PiAi,
  servers: BedrockServers,
  model: BedrockModel,
  bundleDirectory: string,
) {
  const [request] = await expectAnswer(servers, 'with static keys', 1, () =>
    answerText(piAi.stream(model, bedrockSmokeContext(model), { env: STATIC_ENV, maxRetries: 0 })),
  )
  if (!moduleFileLoaded(bundleDirectory)) {
    throw smokeFailure(`Pi answered through Bedrock without ${AWS_SDK_MODULE_FILE_NAME}`)
  }
  expectSigned(request, STATIC_KEY_ID)
  const body = request?.body ?? ''
  for (const part of ['"format":"png"', '"status":"error"', '"cachePoint":{"type":"default"}']) {
    if (!body.includes(part)) throw smokeFailure(`the Bedrock request has no ${part}: ${body}`)
  }
  return `HTTP/2 with static keys through ${AWS_SDK_MODULE_FILE_NAME}`
}

/**
 * Claude on Bedrock rejecting the strict tools: Pi sends the request again without them only for a
 * `BedrockRuntimeServiceException`, the class it read from the stand-in.
 */
async function checkStrictToolsRetry(piAi: PiAi, servers: BedrockServers, model: BedrockModel) {
  servers.replies.push(
    rejection(HTTP_BAD_REQUEST, 'ValidationException', 'Too many strict tools (21). Max 20.'),
  )
  const [rejected, retried] = await expectAnswer(servers, 'after rejected strict tools', 2, () =>
    answerText(piAi.stream(model, bedrockSmokeContext(model), { env: STATIC_ENV, maxRetries: 0 })),
  )
  if (!rejected?.body.includes('"strict":true') || retried?.body.includes('"strict":true')) {
    throw smokeFailure('Pi did not send the strict tools first and then without them')
  }
  return 'strict tools sent again without strict after a ValidationException'
}

/** The app's retry around the loaded streams: an expired-credential failure is sent once more. */
async function checkExpiredCredentialRetry(
  piAi: PiAi,
  servers: BedrockServers,
  model: BedrockModel,
) {
  servers.replies.push(
    rejection(
      HTTP_FORBIDDEN,
      'ExpiredTokenException',
      'The security token included in the request is expired',
    ),
  )
  await expectAnswer(servers, 'after expired credentials', 2, () =>
    answerText(
      piAi.streamSimple(model, bedrockSmokeContext(model), { env: STATIC_ENV, maxRetries: 0 }),
    ),
  )
  return 'streamSimple retried after expired credentials'
}

/**
 * A profile's keys from the credential chain (`defaultProvider`) and an HTTP proxy, through which
 * Pi sends with the SDK's HTTP/1.1 handler and the proxy agents. The proxy is the HTTP/1.1 server,
 * which is also the endpoint: a request it saw by its absolute URL came through the proxy.
 */
async function checkProfileThroughProxy(
  piAi: PiAi,
  servers: BedrockServers,
  catalogModel: BedrockModel,
) {
  const model = { ...catalogModel, baseUrl: servers.http1Origin }
  const env = {
    AWS_REGION: REGION,
    HTTP_PROXY: servers.http1Origin,
    NO_PROXY: 'smoke.invalid',
    no_proxy: 'smoke.invalid',
  }
  const [request] = await expectAnswer(servers, 'with a profile through a proxy', 1, () =>
    answerText(
      piAi.stream(model, bedrockSmokeContext(model), { env, profile: 'smoke', maxRetries: 0 }),
    ),
  )
  expectSigned(request, PROFILE_KEY_ID)
  if (!request?.url.startsWith(`${servers.http1Origin}/model/`)) {
    throw smokeFailure(
      `the Bedrock request did not come through the proxy: ${String(request?.url)}`,
    )
  }
  return 'HTTP/1.1 through a proxy with a profile from the credential chain'
}
