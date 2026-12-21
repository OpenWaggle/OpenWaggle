import fs from 'node:fs/promises'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { ExtensionPackageFetcher } from '../../ports/extension-package-fetcher'
import {
  installExtension,
  listInstalledExtensions,
  readInstalledExtensionRepository,
  uninstallExtension,
  updateExtensions,
} from '../extension-install-service'
import {
  failure,
  GLOBAL_SCOPE,
  packageFiles,
  pathExists,
  readRecords,
  runInstall,
  setupInstallTest,
  writeFiles,
  writeZip,
} from './extension-install-test-support'

describe('updating and removing installed extensions', () => {
  it('updates from the recorded zip and leaves an extension the person turned off, off', async () => {
    const context = await setupInstallTest()
    const zipPath = path.join(context.directory, 'tool.zip')
    await writeZip({ zipPath, files: packageFiles({ id: 'tool-ext' }) })
    await runInstall(context, installExtension({ source: zipPath, scope: GLOBAL_SCOPE }))
    context.lifecycle.disable('tool-ext', GLOBAL_SCOPE)
    await writeZip({ zipPath, files: packageFiles({ id: 'tool-ext', version: '2.0.0' }) })

    const updated = await runInstall(context, updateExtensions({ scope: GLOBAL_SCOPE }))

    expect(updated.extensions).toEqual([
      expect.objectContaining({
        id: 'tool-ext',
        status: 'updated',
        fromVersion: '1.0.0',
        toVersion: '2.0.0',
      }),
    ])
    expect(context.lifecycle.states.has(context.lifecycle.key('tool-ext', GLOBAL_SCOPE))).toBe(true)
    const listed = await runInstall(context, listInstalledExtensions({ scope: GLOBAL_SCOPE }))
    expect(listed.extensions).toEqual([
      expect.objectContaining({ id: 'tool-ext', version: '2.0.0', enabled: false }),
    ])
  })

  it('keeps a pinned npm version, moves an unpinned one, and carries hoisted dependencies', async () => {
    const context = await setupInstallTest()
    let publishedVersion = '1.0.0'
    const fetched: string[] = []
    const fetcher = ExtensionPackageFetcher.of({
      fetch: (input) =>
        Effect.promise(async () => {
          fetched.push(input.source)
          const name = input.source.includes('pinned') ? 'pinned-ext' : 'moving-ext'
          const modules = path.join(input.stagingDirectory, 'npm', 'node_modules')
          const packageRoot = path.join(modules, '@scope', name)
          const repository = name === 'moving-ext' ? 'github:acme/moving-ext' : undefined
          await writeFiles(
            packageRoot,
            packageFiles({ id: name, version: publishedVersion, repository }),
          )
          await writeFiles(path.join(modules, 'left-pad'), { 'index.js': 'module.exports = 1\n' })
          await writeFiles(path.join(modules, '.bin'), { tool: '#!/bin/sh\n' })
          return { packageRoot, hoistedDependenciesRoot: modules }
        }),
    })
    await runInstall(
      context,
      installExtension({ source: 'npm:@scope/pinned-ext@1.0.0', scope: GLOBAL_SCOPE }),
      fetcher,
    )
    await runInstall(
      context,
      installExtension({ source: 'npm:@scope/moving-ext', scope: GLOBAL_SCOPE }),
      fetcher,
    )
    publishedVersion = '1.1.0'

    const updated = await runInstall(context, updateExtensions({ scope: GLOBAL_SCOPE }), fetcher)

    expect(updated.extensions.map((entry) => [entry.id, entry.status, entry.toVersion])).toEqual([
      ['moving-ext', 'updated', '1.1.0'],
      ['pinned-ext', 'pinned', '1.0.0'],
    ])
    expect(fetched).toEqual([
      'npm:@scope/pinned-ext@1.0.0',
      'npm:@scope/moving-ext',
      'npm:@scope/moving-ext',
    ])
    const movingPath = path.join(context.globalRootPath, 'moving-ext')
    expect(await fs.readdir(path.join(movingPath, 'node_modules'))).toEqual(['left-pad'])
    const listed = await runInstall(context, listInstalledExtensions({ scope: GLOBAL_SCOPE }))
    expect(listed.extensions.map((extension) => [extension.id, extension.repository])).toEqual([
      ['moving-ext', 'https://github.com/acme/moving-ext'],
      ['pinned-ext', null],
    ])
    expect(
      await runInstall(
        context,
        readInstalledExtensionRepository({ scope: GLOBAL_SCOPE, extensionId: 'moving-ext' }),
      ),
    ).toBe('https://github.com/acme/moving-ext')
  })

  it('reports a source that fails to fetch and still updates the others', async () => {
    const context = await setupInstallTest()
    const zipPath = path.join(context.directory, 'gone.zip')
    await writeZip({ zipPath, files: packageFiles({ id: 'gone-ext' }) })
    await runInstall(context, installExtension({ source: zipPath, scope: GLOBAL_SCOPE }))
    await fs.rm(zipPath)

    const updated = await runInstall(context, updateExtensions({ scope: GLOBAL_SCOPE }))

    expect(updated.extensions).toEqual([
      expect.objectContaining({
        id: 'gone-ext',
        status: 'failed',
        message: `There is no zip file at ${zipPath}.`,
      }),
    ])
    expect(await pathExists(path.join(context.globalRootPath, 'gone-ext'))).toBe(true)
  })

  it('deletes a copied extension and its lifecycle record on remove', async () => {
    const context = await setupInstallTest()
    const zipPath = path.join(context.directory, 'removed.zip')
    await writeZip({ zipPath, files: packageFiles({ id: 'removed-ext' }) })
    await runInstall(context, installExtension({ source: zipPath, scope: GLOBAL_SCOPE }))
    context.lifecycle.disable('removed-ext', GLOBAL_SCOPE)

    const removed = await runInstall(
      context,
      uninstallExtension({ scope: GLOBAL_SCOPE, extensionId: 'removed-ext' }),
    )

    expect(removed.removal).toBe('deleted')
    expect(await pathExists(path.join(context.globalRootPath, 'removed-ext'))).toBe(false)
    expect(context.lifecycle.states.size).toBe(0)
    expect(await readRecords(context.globalRootPath)).toEqual({ version: 1, extensions: {} })
    expect(
      await failure(
        runInstall(
          context,
          uninstallExtension({ scope: GLOBAL_SCOPE, extensionId: 'removed-ext' }),
        ),
      ),
    ).toBe('No extension removed-ext is installed in this scope.')
  })

  it('reads a record written before repositories were kept as having none', async () => {
    const context = await setupInstallTest()
    const packagePath = path.join(context.globalRootPath, 'old-ext')
    await writeFiles(packagePath, packageFiles({ id: 'old-ext' }))
    const record = {
      kind: 'zip',
      source: '/gone/old.zip',
      pinned: false,
      installedAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    }
    await writeFiles(context.globalRootPath, {
      '.installs.json': JSON.stringify({ version: 1, extensions: { 'old-ext': record } }),
    })

    const listed = await runInstall(context, listInstalledExtensions({ scope: GLOBAL_SCOPE }))

    expect(listed.extensions).toEqual([
      expect.objectContaining({ id: 'old-ext', source: expect.anything(), repository: null }),
    ])
    expect(
      await runInstall(
        context,
        readInstalledExtensionRepository({ scope: GLOBAL_SCOPE, extensionId: 'old-ext' }),
      ),
    ).toBeNull()
  })
})
