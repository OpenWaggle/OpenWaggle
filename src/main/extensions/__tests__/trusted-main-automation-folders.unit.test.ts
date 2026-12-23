import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { trustedMainAutomationFolder } from '../trusted-main-automation-folders'
import type { DiscoveredExtensionPackage } from '../types'

let root = ''
let installed = ''
let other = ''
let linkToInstalled = ''
let realInstalled = ''

beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'trusted-main-automation-'))
  installed = path.join(root, 'memory-notebook')
  other = path.join(root, 'other')
  linkToInstalled = path.join(root, 'link-to-notebook')
  await fs.mkdir(installed)
  await fs.mkdir(other)
  await fs.symlink(installed, linkToInstalled, 'dir')
  realInstalled = await fs.realpath(installed)
})

afterAll(async () => {
  await fs.rm(root, { recursive: true, force: true })
})

function folderInstall(folder: string, overrides: Partial<DiscoveredExtensionPackage> = {}) {
  const extensionPackage: DiscoveredExtensionPackage = {
    id: 'openwaggle-memory-notebook',
    scope: { kind: 'global' },
    packagePath: folder,
    manifestPath: path.join(folder, 'openwaggle.extension.json'),
    manifest: null,
    buildPlan: null,
    contentHash: 'content-hash',
    sdkCompatibility: null,
    diagnostics: [],
    linkedFolder: true,
    installSource: { kind: 'folder', source: folder, pinned: false },
    ...overrides,
  }
  return extensionPackage
}

async function decide(input: {
  readonly listed: (folders: { installed: string; other: string; link: string }) => string
  readonly extensionPackage?: (folders: { installed: string }) => DiscoveredExtensionPackage
  readonly isPackaged?: boolean
}) {
  const logger = { warn: vi.fn<(message: string, data?: object) => void>() }
  const folder = await trustedMainAutomationFolder({
    extensionPackage: input.extensionPackage?.({ installed }) ?? folderInstall(installed),
    listedFolders: input.listed({ installed, other, link: linkToInstalled }),
    isPackaged: () => input.isPackaged ?? false,
    logger,
  })
  return { folder, warnings: logger.warn.mock.calls }
}

describe('trustedMainAutomationFolder (ADR 0100)', () => {
  it('allows a folder install from a listed folder, and says so at warn level', async () => {
    const { folder, warnings } = await decide({ listed: (f) => `${f.other}, ${f.installed}` })
    expect(folder).toBe(realInstalled)
    expect(warnings).toEqual([
      [
        'Hidden QA runs a trusted main extension from a listed folder',
        { extensionId: 'openwaggle-memory-notebook', folder: realInstalled },
      ],
    ])
  })

  it('resolves a symlinked listed folder to the folder it names', async () => {
    expect((await decide({ listed: (f) => f.link })).folder).toBe(realInstalled)
  })

  it.each([
    ['another folder is listed', { listed: (f: { other: string }) => f.other }],
    [
      'the package is not a folder install',
      {
        listed: (f: { installed: string }) => f.installed,
        extensionPackage: (f: { installed: string }) =>
          folderInstall(f.installed, {
            installSource: { kind: 'zip', source: f.installed, pinned: false },
          }),
      },
    ],
    [
      'the package runs from somewhere else than its recorded folder',
      {
        listed: (f: { installed: string }) => f.installed,
        extensionPackage: (f: { installed: string }) =>
          folderInstall(f.installed, { packagePath: path.join(root, 'other') }),
      },
    ],
    [
      'the package is a project install',
      {
        listed: (f: { installed: string }) => f.installed,
        extensionPackage: (f: { installed: string }) =>
          folderInstall(f.installed, { scope: { kind: 'project', projectPath: root } }),
      },
    ],
    ['the variable is empty', { listed: () => ' , ' }],
  ])('refuses when %s', async (_case, input) => {
    expect((await decide(input)).folder).toBeNull()
  })

  it('ignores and warns about a relative folder', async () => {
    const relative = path.relative(process.cwd(), installed)
    const { folder, warnings } = await decide({ listed: () => relative })
    expect(folder).toBeNull()
    expect(warnings).toEqual([
      ['Ignored a relative folder in OPENWAGGLE_AUTOMATION_TRUSTED_MAIN', { folder: relative }],
    ])
  })

  it('ignores and warns about a folder that does not exist', async () => {
    const missing = path.join(root, 'missing')
    const { folder, warnings } = await decide({ listed: () => missing })
    expect(folder).toBeNull()
    expect(warnings).toEqual([
      ['Ignored a missing folder in OPENWAGGLE_AUTOMATION_TRUSTED_MAIN', { folder: missing }],
    ])
  })

  it('ignores the variable in a packaged build', async () => {
    const { folder, warnings } = await decide({ listed: (f) => f.installed, isPackaged: true })
    expect(folder).toBeNull()
    expect(warnings).toEqual([['Ignored OPENWAGGLE_AUTOMATION_TRUSTED_MAIN in a packaged build']])
  })
})
