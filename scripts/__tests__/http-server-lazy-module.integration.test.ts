import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { loadHttpServerModule } from '../../src/main/adapters/http-server/http-server-module'
import { HTTP_SERVER_MODULE_FILE_NAME } from '../../src/main/adapters/http-server/http-server-module-file'
import { HTTP_SERVER_LAZY_MODULE } from '../vite/http-server-lazy-module'
import { buildMainLazyModules } from '../vite/main-lazy-modules'

/**
 * The HTTP server file as the main build emits it (scripts/vite/http-server-lazy-module.ts), loaded
 * by its loader. Built inside the checkout, as beside the main bundle.
 */
let outDir = ''

const NODE = {
  requireFile: createRequire(import.meta.url),
  flushCompileCache: () => undefined,
  defer: () => undefined,
}

beforeAll(async () => {
  await mkdir(path.resolve('.tmp'), { recursive: true })
  outDir = await mkdtemp(path.resolve('.tmp', 'http-server-lazy-module-'))
  await buildMainLazyModules([HTTP_SERVER_LAZY_MODULE], outDir, {})
}, 120_000)

afterAll(async () => {
  await rm(outDir, { recursive: true, force: true })
})

function serverFile() {
  return loadHttpServerModule(path.join(outDir, HTTP_SERVER_MODULE_FILE_NAME), NODE)
}

describe('the HTTP server file', () => {
  it("answers a loopback request through the listener with Node's request and response", async () => {
    const { serveNodeHttpListener } = await serverFile()
    const listening = await serveNodeHttpListener(
      { port: 0, host: '127.0.0.1' },
      (request, response) => {
        response.setHeader('content-type', 'text/plain')
        response.end(`${request.method ?? ''} ${request.url ?? ''}`)
      },
    )
    try {
      const answer = await fetch(`http://127.0.0.1:${String(listening.port)}/mcp?x=1`, {
        method: 'POST',
        body: 'ignored',
      })
      expect(answer.status).toBe(200)
      expect(await answer.text()).toBe('POST /mcp?x=1')
    } finally {
      await listening.close()
    }
  })

  it("fails a port in use with Node's own error", async () => {
    const { serveNodeHttpListener } = await serverFile()
    const first = await serveNodeHttpListener(
      { port: 0, host: '127.0.0.1' },
      (_request, response) => response.end(),
    )
    try {
      await expect(
        serveNodeHttpListener({ port: first.port, host: '127.0.0.1' }, (_request, response) =>
          response.end(),
        ),
      ).rejects.toMatchObject({ code: 'EADDRINUSE' })
    } finally {
      await first.close()
    }
  })
})
