import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import type { ExtensionBrokerTransport } from '@shared/extension-sdk-core'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { discoverExtensionPackages } from '../../adapters/extensions/discovery'
import { removeTemporaryEntries } from '../../test-support/temporary-test-directory'
import { TRUSTED_MAIN_MODULE } from '../../test-support/trusted-main-fixtures'
import {
  activateTrustedMainExtension,
  importTrustedMainExtensionModule,
} from '../trusted-main-runtime'
import type { DiscoveredExtensionPackage } from '../types'
import { listenLocalHttpsServer } from './trusted-main-test-server'

// The runtime stages trusted entries in one cache directory per process, in the temp directory.
afterAll(() => removeTemporaryEntries('openwaggle-trusted-main-'))

let tmpRoot = ''

async function writeText(filePath: string, value: string) {
  await fs.mkdir(path.dirname(filePath), { recursive: true })
  await fs.writeFile(filePath, value, 'utf-8')
}

async function writeJson(filePath: string, value: unknown) {
  await writeText(filePath, `${JSON.stringify(value, null, 2)}\n`)
}

function packageContentHash(extensionPackage: DiscoveredExtensionPackage) {
  if (extensionPackage.contentHash === null) {
    throw new Error('Expected extension package content hash.')
  }
  return extensionPackage.contentHash
}

/**
 * Writes a project with one trusted main extension whose entry is a copy of the `main` fixture
 * module (TRUSTED_MAIN_MODULE), with `values` in `dist/values.json` and `modules` copied into
 * `dist/` under their names, all built artifacts.
 */
async function writeTrustedMainPackage(input: {
  readonly main: string
  readonly values?: object
  readonly networkOrigins?: readonly string[]
  readonly modules?: readonly { readonly name: string; readonly source: string }[]
}) {
  const projectPath = path.join(tmpRoot, 'project')
  const packagePath = path.join(projectPath, '.openwaggle', 'extensions', 'sample-extension')
  const trustedMainPath = 'dist/main.mts'
  const valuesPath = 'dist/values.json'
  const modules = input.modules ?? []

  await writeJson(path.join(packagePath, OPENWAGGLE_EXTENSION.MANIFEST_FILE), {
    manifestVersion: 1,
    id: 'sample-extension',
    name: 'Sample Extension',
    version: '1.0.0',
    sdk: { openwaggle: '>=0.1.0 <0.2.0' },
    sourceFiles: ['src/index.ts'],
    builtArtifacts: [
      trustedMainPath,
      ...(input.values === undefined ? [] : [valuesPath]),
      ...modules.map((module) => `dist/${module.name}`),
    ],
    trusted: {
      main: trustedMainPath,
    },
    ...(input.networkOrigins !== undefined ? { network: { origins: input.networkOrigins } } : {}),
  })
  await writeText(path.join(packagePath, 'src', 'index.ts'), 'export const source = true\n')
  await fs.mkdir(path.join(packagePath, 'dist'), { recursive: true })
  await fs.copyFile(input.main, path.join(packagePath, trustedMainPath))
  if (input.values !== undefined) {
    await writeText(path.join(packagePath, valuesPath), JSON.stringify(input.values))
  }
  for (const module of modules) {
    await fs.copyFile(module.source, path.join(packagePath, 'dist', module.name))
  }

  const packages = await discoverExtensionPackages({
    projectPath,
    hostSdkVersion: OPENWAGGLE_EXTENSION.SDK_VERSION,
  })
  const extensionPackage = packages[0]
  if (!extensionPackage) {
    throw new Error('Expected discovered extension package.')
  }

  return { extensionPackage, packagePath, projectPath }
}

const unusedTransport: ExtensionBrokerTransport = async () => {
  throw new Error('Unexpected broker invocation.')
}

describe('trusted main extension runtime', () => {
  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-trusted-main-'))
  })

  afterEach(async () => {
    if (tmpRoot) {
      await fs.rm(tmpRoot, { recursive: true, force: true })
      tmpRoot = ''
    }
  })

  it('imports and activates a hash-pinned trusted main entry with public SDK context', async () => {
    const eventsPath = path.join(tmpRoot, 'events.jsonl')
    const cleanupPath = path.join(tmpRoot, 'cleanup.txt')
    const { extensionPackage } = await writeTrustedMainPackage({
      main: TRUSTED_MAIN_MODULE.context,
      values: { eventsFile: eventsPath, cleanupFile: cleanupPath },
    })

    const activation = await activateTrustedMainExtension({
      extensionPackage,
      contentHash: packageContentHash(extensionPackage),
      transport: unusedTransport,
    })
    await activation.cleanup?.()

    const events = await fs.readFile(eventsPath, 'utf-8')
    const cleanup = await fs.readFile(cleanupPath, 'utf-8')
    expect(events).toContain('"extensionId":"sample-extension"')
    expect(events).toContain('"extensionName":"Sample Extension"')
    expect(events).toContain('"hasSdkInvoke":true')
    expect(events).toContain('"hasElectronField":false')
    expect(cleanup).toBe('sample-extension')
  })

  it('allows trusted main HTTPS egress only to declared network origins', async () => {
    let requestCount = 0
    const server = await listenLocalHttpsServer({
      onRequest: () => {
        requestCount += 1
      },
    })

    try {
      const { extensionPackage } = await writeTrustedMainPackage({
        networkOrigins: [server.origin],
        main: TRUSTED_MAIN_MODULE.egress,
        values: { case: 'an HTTPS request to the url', url: `${server.origin}/allowed` },
      })

      await activateTrustedMainExtension({
        extensionPackage,
        contentHash: packageContentHash(extensionPackage),
        transport: unusedTransport,
      })

      expect(requestCount).toBe(1)
    } finally {
      await server.close()
    }
  })

  it('denies undeclared trusted main HTTPS egress before opening a socket', async () => {
    let requestCount = 0
    const server = await listenLocalHttpsServer({
      onRequest: () => {
        requestCount += 1
      },
    })

    try {
      const { extensionPackage } = await writeTrustedMainPackage({
        main: TRUSTED_MAIN_MODULE.egress,
        values: { case: 'an HTTPS request to the url', url: `${server.origin}/denied` },
      })

      await expect(
        activateTrustedMainExtension({
          extensionPackage,
          contentHash: packageContentHash(extensionPackage),
          transport: unusedTransport,
        }),
      ).rejects.toThrow('undeclared network egress')
      expect(requestCount).toBe(0)
    } finally {
      await server.close()
    }
  })

  it('denies trusted main fetch egress when no network origin is declared', async () => {
    const { extensionPackage } = await writeTrustedMainPackage({
      main: TRUSTED_MAIN_MODULE.egress,
      values: { case: 'a fetch to api.github.com' },
    })

    await expect(
      activateTrustedMainExtension({
        extensionPackage,
        contentHash: packageContentHash(extensionPackage),
        transport: unusedTransport,
      }),
    ).rejects.toThrow('undeclared network egress')
  })

  it('denies trusted main raw socket egress even with named Node imports', async () => {
    const { extensionPackage } = await writeTrustedMainPackage({
      main: TRUSTED_MAIN_MODULE.egress,
      values: { case: 'a named import of net.connect to port 443' },
    })

    await expect(
      activateTrustedMainExtension({
        extensionPackage,
        contentHash: packageContentHash(extensionPackage),
        transport: unusedTransport,
      }),
    ).rejects.toThrow('Raw sockets are not permitted')
  })

  it('keeps trusted main cleanup callbacks inside the network policy', async () => {
    const { extensionPackage } = await writeTrustedMainPackage({
      main: TRUSTED_MAIN_MODULE.egress,
      values: { case: 'a cleanup that fetches api.github.com' },
    })

    const activation = await activateTrustedMainExtension({
      extensionPackage,
      contentHash: packageContentHash(extensionPackage),
      transport: unusedTransport,
    })

    await expect(async () => {
      await activation.cleanup?.()
    }).rejects.toThrow('undeclared network egress')
  })

  it('rejects trusted main code after its pinned content hash changes', async () => {
    const { extensionPackage, packagePath } = await writeTrustedMainPackage({
      main: TRUSTED_MAIN_MODULE.empty,
    })
    const pinnedHash = packageContentHash(extensionPackage)

    // The same module with one more line break: different bytes, so a different content hash.
    await fs.appendFile(path.join(packagePath, 'dist', 'main.mts'), '\n')

    await expect(importTrustedMainExtensionModule(extensionPackage, pinnedHash)).rejects.toThrow(
      'Trusted main runtime entry for "sample-extension" is unavailable.',
    )
  })

  it('reloads changed transitive trusted main modules with the new content hash', async () => {
    const eventsPath = path.join(tmpRoot, 'transitive-events.txt')
    const { extensionPackage, packagePath, projectPath } = await writeTrustedMainPackage({
      main: TRUSTED_MAIN_MODULE.transitiveMain,
      values: { eventsFile: eventsPath },
      modules: [{ name: 'helper.mts', source: TRUSTED_MAIN_MODULE.transitiveHelper }],
    })

    await activateTrustedMainExtension({
      extensionPackage,
      contentHash: packageContentHash(extensionPackage),
      transport: unusedTransport,
    })

    await fs.copyFile(
      TRUSTED_MAIN_MODULE.transitiveHelperChanged,
      path.join(packagePath, 'dist', 'helper.mts'),
    )
    const updatedPackages = await discoverExtensionPackages({
      projectPath,
      hostSdkVersion: OPENWAGGLE_EXTENSION.SDK_VERSION,
    })
    const updatedPackage = updatedPackages[0]
    if (!updatedPackage) {
      throw new Error('Expected rediscovered extension package.')
    }

    await activateTrustedMainExtension({
      extensionPackage: updatedPackage,
      contentHash: packageContentHash(updatedPackage),
      transport: unusedTransport,
    })

    await expect(fs.readFile(eventsPath, 'utf8')).resolves.toBe('old\nnew\n')
  })

  it('rejects modules that do not export activate(context)', async () => {
    const { extensionPackage } = await writeTrustedMainPackage({
      main: TRUSTED_MAIN_MODULE.notActivate,
    })

    await expect(
      importTrustedMainExtensionModule(extensionPackage, packageContentHash(extensionPackage)),
    ).rejects.toThrow('Trusted main extension module must export an activate(context) function.')
  })
})
