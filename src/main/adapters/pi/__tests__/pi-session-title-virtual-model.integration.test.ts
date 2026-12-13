import fs from 'node:fs/promises'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import path from 'node:path'
import { SupportedModelId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { installScriptFixture, PI_EXTENSION } from '../../../test-support/script-fixtures'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import {
  createPiSessionTitleGenerator,
  projectTitleModelRuntime,
} from '../pi-session-title-generator'

const NO_OPENWAGGLE_EXTENSIONS = {
  manager: { listPackages: () => Effect.succeed([]) },
  lifecycleRepository: {
    get: () => Effect.succeed(null),
    list: () => Effect.succeed([]),
    upsert: () => Effect.void,
  },
  projectOverridesRepository: { get: () => Effect.succeed(null), upsert: () => Effect.void },
}

const servers: Server[] = []
afterEach(async () => {
  vi.unstubAllEnvs()
  await Promise.all(servers.splice(0).map((server) => new Promise((done) => server.close(done))))
})

async function bodyOf(request: IncomingMessage) {
  let body = ''
  for await (const chunk of request) body += String(chunk)
  return body
}

function answerTitleRequest(text: string, requestedModels: string[], response: ServerResponse) {
  const body: unknown = JSON.parse(text)
  requestedModels.push(
    typeof body === 'object' && body !== null && 'model' in body ? String(body.model) : '',
  )
  const chunk = (delta: object, finish: string | null) =>
    `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'echo', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`
  response.writeHead(200, { 'content-type': 'text/event-stream' })
  response.write(chunk({ role: 'assistant', content: '{"title":"Routed title"}' }, null))
  response.write(chunk({}, 'stop'))
  response.end('data: [DONE]\n\n')
}

/** An OpenAI-compatible backend that answers every chat completion with one title. */
async function titleBackend() {
  const requestedModels: string[] = []
  const server = createServer((request, response) => {
    void bodyOf(request)
      .then((text) => answerTitleRequest(text, requestedModels, response))
      .catch((error: unknown) => response.destroy(error instanceof Error ? error : undefined))
  })
  servers.push(server)
  await new Promise<void>((listening) => server.listen(0, '127.0.0.1', listening))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Expected a TCP address')
  const { port } = address
  return { baseUrl: `http://127.0.0.1:${port}/v1`, requestedModels }
}

/** A project whose Pi extension registers a backend and a virtual model that routes to it. */
async function projectWithRouter(baseUrl: string) {
  const projectPath = await temporaryTestDirectory('ow-title-router-')
  await installScriptFixture(
    PI_EXTENSION.qaRouter,
    path.join(projectPath, '.pi', 'extensions', 'qa-router.ts'),
    { baseUrl, sessionStartedFile: path.join(projectPath, 'session-started') },
  )
  return projectPath
}

describe('a virtual model as the Title model', () => {
  it('routes the title request through the project runtime to its physical model', async () => {
    vi.stubEnv('PI_CODING_AGENT_DIR', await temporaryTestDirectory('ow-pi-agent-'))
    const backend = await titleBackend()
    const projectPath = await projectWithRouter(backend.baseUrl)
    const generator = createPiSessionTitleGenerator({
      modelRuntime: projectTitleModelRuntime(NO_OPENWAGGLE_EXTENSIONS),
    })

    const response = await Effect.runPromise(
      generator.generate({
        projectPath,
        sessionModel: null,
        titleModel: SupportedModelId('qarouter/auto'),
        systemPrompt: 'Title it.',
        prompt: 'Debate the design',
      }),
    )

    expect(response).toEqual({
      text: '{"title":"Routed title"}',
      modelRef: SupportedModelId('qarouter/auto'),
    })
    expect(backend.requestedModels).toEqual(['echo'])
    await expect(fs.access(path.join(projectPath, 'session-started'))).rejects.toThrow()
  })
})
