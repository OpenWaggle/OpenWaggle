import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { removeTemporaryEntries } from '../../test-support/temporary-test-directory'
import {
  TRUSTED_MAIN_MODULE,
  type TrustedMainEgressCase,
} from '../../test-support/trusted-main-fixtures'
import {
  activateTrustedMainPackage,
  writeTrustedMainPackage as writeTrustedMainPackageIn,
} from './trusted-main-test-package'

// The runtime stages trusted entries in one cache directory per process, in the temp directory.
afterAll(() => removeTemporaryEntries('openwaggle-trusted-main-'))

let tmpRoot = ''

/** A package whose entry tries the egress case (tests/fixtures/trusted-main/egress.mts). */
function writeTrustedMainPackage(input: {
  readonly egressCase: TrustedMainEgressCase
  readonly event?: string
  readonly outcomeKey?: string
  readonly networkOrigins?: readonly string[]
}) {
  const { egressCase, networkOrigins, ...values } = input
  return writeTrustedMainPackageIn({
    root: tmpRoot,
    main: TRUSTED_MAIN_MODULE.egress,
    values: { case: egressCase, ...values },
    ...(networkOrigins === undefined ? {} : { networkOrigins }),
  })
}

describe('trusted main extension runtime network policy', () => {
  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-trusted-main-network-'))
  })

  afterEach(async () => {
    if (tmpRoot) {
      await fs.rm(tmpRoot, { recursive: true, force: true })
      tmpRoot = ''
    }
  })

  it('denies trusted main HTTPS egress with custom DNS lookup', async () => {
    const extensionPackage = await writeTrustedMainPackage({
      networkOrigins: ['https://api.github.com'],
      egressCase: 'an HTTPS request with a custom DNS lookup',
    })

    await expect(activateTrustedMainPackage(extensionPackage)).rejects.toThrow(
      'Custom DNS lookup functions can bypass the declared origin',
    )
  })

  it('denies trusted main fetch egress with custom dispatchers', async () => {
    const extensionPackage = await writeTrustedMainPackage({
      networkOrigins: ['https://api.github.com'],
      egressCase: 'a fetch with a custom dispatcher',
    })

    await expect(activateTrustedMainPackage(extensionPackage)).rejects.toThrow(
      'Custom fetch dispatchers can bypass the declared origin',
    )
  })

  it('denies trusted main fetch egress when a Request carries custom dispatchers', async () => {
    const extensionPackage = await writeTrustedMainPackage({
      networkOrigins: ['https://api.github.com'],
      egressCase: 'a fetch of a Request with a custom dispatcher',
    })

    await expect(activateTrustedMainPackage(extensionPackage)).rejects.toThrow(
      'Request objects can preserve custom fetch agents or dispatchers',
    )
  })

  it('denies trusted main Unix socket paths before opening a socket', async () => {
    const extensionPackage = await writeTrustedMainPackage({
      networkOrigins: ['https://localhost'],
      egressCase: 'an HTTPS request to a Unix socket path',
    })

    await expect(activateTrustedMainPackage(extensionPackage)).rejects.toThrow('Unix socket')
  })

  it('denies trusted main child process network escape hatches', async () => {
    const extensionPackage = await writeTrustedMainPackage({
      networkOrigins: ['https://api.github.com'],
      egressCase: 'a named import of child_process.spawn',
    })

    await expect(activateTrustedMainPackage(extensionPackage)).rejects.toThrow(
      'Child processes can bypass declared network origins',
    )
  })

  it('keeps externally emitted trusted main callbacks inside the network policy', async () => {
    const eventName = 'openwaggle-test-trusted-main-external-callback'
    const outcomeKey = 'openwaggleTestTrustedMainExternalCallbackOutcome'
    const extensionPackage = await writeTrustedMainPackage({
      networkOrigins: ['https://api.github.com'],
      egressCase: 'a spawnSync in a listener for the event',
      event: eventName,
      outcomeKey,
    })

    await activateTrustedMainPackage(extensionPackage)

    try {
      Reflect.apply(process.emit, process, [eventName])
      expect(Reflect.get(globalThis, outcomeKey)).toContain(
        'Child processes can bypass declared network origins',
      )
    } finally {
      Reflect.deleteProperty(globalThis, outcomeKey)
    }
  })

  it('denies trusted main UDP socket network escape hatches', async () => {
    const extensionPackage = await writeTrustedMainPackage({
      networkOrigins: ['https://api.github.com'],
      egressCase: 'a named import of dgram.createSocket',
    })

    await expect(activateTrustedMainPackage(extensionPackage)).rejects.toThrow(
      'UDP sockets are not permitted',
    )
  })

  it('denies trusted main direct DNS resolution network escape hatches', async () => {
    const extensionPackage = await writeTrustedMainPackage({
      networkOrigins: ['https://api.github.com'],
      egressCase: 'a named import of dns/promises resolve4',
    })

    await expect(activateTrustedMainPackage(extensionPackage)).rejects.toThrow(
      'Direct DNS resolution can bypass declared network origins',
    )
  })

  it('denies trusted main HTTP/2 network escape hatches', async () => {
    const extensionPackage = await writeTrustedMainPackage({
      networkOrigins: ['https://api.github.com'],
      egressCase: 'a named import of http2.connect',
    })

    await expect(activateTrustedMainPackage(extensionPackage)).rejects.toThrow(
      'HTTP/2 clients are not permitted',
    )
  })

  it('denies trusted main worker thread network escape hatches', async () => {
    const extensionPackage = await writeTrustedMainPackage({
      networkOrigins: ['https://api.github.com'],
      egressCase: 'a named import of worker_threads.Worker',
    })

    await expect(activateTrustedMainPackage(extensionPackage)).rejects.toThrow(
      'Worker threads can bypass trusted main network guards',
    )
  })
})
