import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { RawData } from 'ws'
import { loadWsModule } from '../../src/main/adapters/ws/ws'
import { WS_MODULE_FILE_NAME } from '../../src/main/utils/main-lazy-module-file-names'
import { buildMainLazyModules, MAIN_LAZY_MODULES } from '../vite/main-lazy-modules'
import { WS_LAZY_MODULE } from '../vite/ws-lazy-module'

let outDir = ''

const NODE = {
  requireFile: createRequire(import.meta.url),
  flushCompileCache: () => undefined,
  defer: () => undefined,
}

beforeAll(async () => {
  await mkdir(path.resolve('.tmp'), { recursive: true })
  outDir = await mkdtemp(path.resolve('.tmp', 'ws-lazy-module-'))
  await buildMainLazyModules([WS_LAZY_MODULE], outDir, {})
}, 120_000)

afterAll(async () => {
  await rm(outDir, { recursive: true, force: true })
})

function rawDataText(data: RawData) {
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8')
  return (Buffer.isBuffer(data) ? data : Buffer.from(data)).toString('utf8')
}

describe('the ws lazy module', () => {
  it('is a main lazy module emitted to the file its loader requires', () => {
    expect(WS_LAZY_MODULE.fileName).toBe(WS_MODULE_FILE_NAME)
    expect(MAIN_LAZY_MODULES).toContain(WS_LAZY_MODULE)
  })

  it('connects a client to a loopback WebSocket server and exchanges a text frame', async () => {
    const { WebSocket, WebSocketServer } = loadWsModule(
      path.join(outDir, WS_MODULE_FILE_NAME),
      NODE,
    )
    const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
    server.on('connection', (socket) => {
      socket.on('message', (data) => {
        socket.send(`echo:${rawDataText(data)}`)
      })
    })
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.once('listening', resolve)
    })
    try {
      const address = server.address()
      if (address === null || typeof address === 'string') {
        throw new Error('WebSocket server did not bind a TCP port')
      }
      const client = new WebSocket(`ws://127.0.0.1:${String(address.port)}`)
      const reply = await new Promise<string>((resolve, reject) => {
        client.once('error', reject)
        client.once('open', () => client.send('ping'))
        client.once('message', (data) => {
          resolve(rawDataText(data))
        })
      })
      expect(reply).toBe('echo:ping')
      client.close()
    } finally {
      await new Promise<void>((resolve) => {
        server.close(() => resolve())
      })
    }
  })
})
