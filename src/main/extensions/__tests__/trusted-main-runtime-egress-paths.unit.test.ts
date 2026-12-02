import fs from 'node:fs/promises'
import { createServer, type Server } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { removeTemporaryEntries } from '../../test-support/temporary-test-directory'
import {
  type BunEgressCase,
  TRUSTED_MAIN_MODULE,
  type TrustedMainEgressCase,
} from '../../test-support/trusted-main-fixtures'
import { BUILTIN_CASES, BUN_CASES, RAW_SOCKET, RUNS_ON_BUN } from './trusted-main-egress-cases'
import { activateTrustedMainPackage, writeTrustedMainPackage } from './trusted-main-test-package'
import { listenLocalHttpsServer } from './trusted-main-test-server'

// The runtime stages trusted entries in one cache directory per process, in the temp directory.
afterAll(() => removeTemporaryEntries('openwaggle-trusted-main-'))

describe('trusted main extension network egress paths', () => {
  let tmpRoot = ''
  let rawServer: Server | null = null
  let rawPort = 0
  let rawConnections = 0

  /** A package whose entry tries the egress case, through the Bun module for Bun's own APIs. */
  function writePackage(input: {
    readonly main?: string
    readonly egressCase: TrustedMainEgressCase | BunEgressCase
    readonly url?: string
    readonly origins: readonly string[]
  }) {
    return writeTrustedMainPackage({
      root: tmpRoot,
      networkOrigins: input.origins,
      main: input.main ?? TRUSTED_MAIN_MODULE.egress,
      values: {
        case: input.egressCase,
        rawPort,
        ...(input.url === undefined ? {} : { url: input.url }),
      },
    })
  }

  beforeAll(async () => {
    const server = createServer((socket) => {
      rawConnections += 1
      socket.destroy()
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    if (address === null || typeof address === 'string') {
      throw new Error('Expected the raw server to listen on a TCP port.')
    }
    rawServer = server
    rawPort = address.port
  })

  afterAll(async () => {
    await new Promise((resolve) => rawServer?.close(resolve))
  })

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-trusted-main-egress-'))
    rawConnections = 0
  })

  afterEach(async () => {
    await fs.rm(tmpRoot, { recursive: true, force: true })
  })

  const cases = [
    ...BUILTIN_CASES.map((egressCase) => ({ ...egressCase, main: TRUSTED_MAIN_MODULE.egress })),
    ...(RUNS_ON_BUN ? BUN_CASES : []).map((egressCase) => ({
      ...egressCase,
      main: TRUSTED_MAIN_MODULE.bunEgress,
    })),
  ]
  for (const egressCase of cases) {
    it(`denies egress through ${egressCase.name}`, async () => {
      const extensionPackage = await writePackage({
        main: egressCase.main,
        egressCase: egressCase.name,
        origins: ['https://api.github.com'],
      })

      await expect(activateTrustedMainPackage(extensionPackage)).rejects.toThrow(egressCase.denial)
      expect(rawConnections).toBe(0)
    })
  }

  it('allows an HTTPS request to a declared hostname origin, including its DNS lookup', async () => {
    let requestCount = 0
    const server = await listenLocalHttpsServer({ onRequest: () => (requestCount += 1) })
    const origin = server.origin.replace('127.0.0.1', 'localhost')
    try {
      const extensionPackage = await writePackage({
        origins: [origin],
        egressCase: 'an HTTPS request to the url',
        url: `${origin}/allowed`,
      })

      await activateTrustedMainPackage(extensionPackage)
      expect(requestCount).toBe(1)
    } finally {
      await server.close()
    }
  })

  it('denies a socket that an allowed request lets its response callback open', async () => {
    const server = await listenLocalHttpsServer({ onRequest: () => undefined })
    try {
      const extensionPackage = await writePackage({
        origins: [server.origin],
        egressCase: 'a socket the response callback of an HTTPS request to the url opens',
        url: `${server.origin}/allowed`,
      })

      await expect(activateTrustedMainPackage(extensionPackage)).rejects.toThrow(RAW_SOCKET)
      expect(rawConnections).toBe(0)
    } finally {
      await server.close()
    }
  })
})
