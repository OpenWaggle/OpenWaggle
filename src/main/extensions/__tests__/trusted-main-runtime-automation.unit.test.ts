import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { ExtensionBrokerTransport } from '@shared/extension-sdk-core'
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest'
import { bindHostShellIdentityForTest } from '../../test-support/host-shell-bindings'
import type { DiscoveredExtensionPackage } from '../types'

const automationEnv = vi.hoisted(() => {
  const state: { listedFolders?: string } = {}
  return state
})

vi.mock('../../env', () => ({
  env: { OPENWAGGLE_AUTOMATION: '1' },
  // The logger reads its level from the same module.
  logLevel: 'info',
  readEnvironmentVariables: () =>
    automationEnv.listedFolders === undefined
      ? {}
      : { OPENWAGGLE_AUTOMATION_TRUSTED_MAIN: automationEnv.listedFolders },
}))

import { activateTrustedMainExtension } from '../trusted-main-activation'
import { TrustedMainAutomationDisabledError } from '../trusted-main-runtime'

const extensionPackage = {
  id: 'automation-escape-probe',
  scope: { kind: 'project', projectPath: '/tmp/project' },
  packagePath: '/tmp/project/.openwaggle/extensions/automation-escape-probe',
  manifestPath:
    '/tmp/project/.openwaggle/extensions/automation-escape-probe/openwaggle.extension.json',
  manifest: null,
  buildPlan: null,
  contentHash: 'content-hash',
  sdkCompatibility: null,
  diagnostics: [],
} satisfies DiscoveredExtensionPackage

const unusedTransport: ExtensionBrokerTransport = async () => {
  throw new Error('Unexpected broker invocation.')
}

let folder = ''

beforeAll(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), 'trusted-main-automation-activation-'))
})

afterEach(() => {
  delete automationEnv.listedFolders
  bindHostShellIdentityForTest()
})

afterAll(async () => {
  await fs.rm(folder, { recursive: true, force: true })
})

function folderInstall() {
  const installed: DiscoveredExtensionPackage = {
    ...extensionPackage,
    scope: { kind: 'global' },
    packagePath: folder,
    manifestPath: path.join(folder, 'openwaggle.extension.json'),
    linkedFolder: true,
    installSource: { kind: 'folder', source: folder, pinned: false },
  }
  return installed
}

function activate(input: {
  readonly extensionPackage: DiscoveredExtensionPackage
  readonly loadModule: () => never
}) {
  return activateTrustedMainExtension({
    extensionPackage: input.extensionPackage,
    contentHash: 'content-hash',
    transport: unusedTransport,
    loadModule: input.loadModule,
  })
}

it('rejects trusted main activation before loading extension code during automation', async () => {
  const loadModule = vi.fn<() => never>()

  await expect(activate({ extensionPackage, loadModule })).rejects.toBeInstanceOf(
    TrustedMainAutomationDisabledError,
  )
  expect(loadModule).not.toHaveBeenCalled()
})

it('loads a folder install from a folder OPENWAGGLE_AUTOMATION_TRUSTED_MAIN lists (ADR 0101)', async () => {
  automationEnv.listedFolders = folder
  const loadModule = vi.fn<() => never>(() => {
    throw new Error('loaded')
  })

  await expect(activate({ extensionPackage: folderInstall(), loadModule })).rejects.toThrow(
    'loaded',
  )
  expect(loadModule).toHaveBeenCalledOnce()
})

it('keeps refusing in a packaged build whatever OPENWAGGLE_AUTOMATION_TRUSTED_MAIN lists', async () => {
  automationEnv.listedFolders = folder
  bindHostShellIdentityForTest({ isPackaged: true })
  const loadModule = vi.fn<() => never>()

  await expect(activate({ extensionPackage: folderInstall(), loadModule })).rejects.toBeInstanceOf(
    TrustedMainAutomationDisabledError,
  )
  expect(loadModule).not.toHaveBeenCalled()
})
