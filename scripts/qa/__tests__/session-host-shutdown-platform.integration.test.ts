import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { restoreNodePlatformServices } from '../../../src/main/test-support/platform-file-system'

/** Where the composition root installs the platform services (platform-services.ts). */
const SERVICES_KEY = Symbol.for('openwaggle.platform-services')

let root = ''

afterEach(async () => {
  restoreNodePlatformServices()
  await fs.rm(root, { recursive: true, force: true })
})

it('shuts a profile down from a launcher that never installed the platform services', async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-qa-shutdown-platform-'))
  // The Bun QA launcher (start-electron-qa.ts) runs no composition root of the main process.
  Reflect.deleteProperty(globalThis, SERVICES_KEY)
  vi.resetModules()
  const { shutdownSessionHostForQa } = await import('../session-host-shutdown')
  const held = vi.fn(async () => undefined)

  await shutdownSessionHostForQa(root, held, 5_000)

  expect(held).toHaveBeenCalledOnce()
})
