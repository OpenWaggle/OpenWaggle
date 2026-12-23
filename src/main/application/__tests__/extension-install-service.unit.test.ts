import fs from 'node:fs/promises'
import path from 'node:path'
import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import { DEFAULT_SETTINGS, type Settings } from '@shared/types/settings'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { SettingsService, type SettingsServiceShape } from '../../services/settings-service'
import type { ExtensionPackageScope } from '../../extensions/types'
import {
  installExtension,
  listInstalledExtensions,
  uninstallExtension,
} from '../extension-install-service'
import { listExtensionPackagesView } from '../extension-manager-view-service'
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

describe('installing an extension from a zip', () => {
  it('copies the package to <root>/<id>, records the zip and turns the extension on', async () => {
    const context = await setupInstallTest()
    const zipPath = path.join(context.directory, 'zipped.zip')
    await writeZip({
      zipPath,
      files: packageFiles({
        id: 'zipped-ext',
        repository: 'git+https://github.com/acme/zipped.git',
      }),
    })
    context.lifecycle.disable('zipped-ext', GLOBAL_SCOPE)

    const result = await runInstall(
      context,
      installExtension({ source: zipPath, scope: GLOBAL_SCOPE }),
    )

    const packagePath = path.join(context.globalRootPath, 'zipped-ext')
    expect(result.extension).toMatchObject({
      id: 'zipped-ext',
      version: '1.0.0',
      packagePath,
      source: { kind: 'zip', source: zipPath, pinned: false },
      repository: 'https://github.com/acme/zipped',
      enabled: true,
    })
    expect(result.replaced).toBe(false)
    expect(await fs.readFile(path.join(packagePath, 'dist/index.js'), 'utf8')).toContain('1.0.0')
    // Installing is trusting: the record that kept it off is gone.
    expect(context.lifecycle.states.size).toBe(0)
    expect(await readRecords(context.globalRootPath)).toMatchObject({
      version: 1,
      extensions: {
        'zipped-ext': {
          kind: 'zip',
          source: zipPath,
          pinned: false,
          repository: 'https://github.com/acme/zipped',
        },
      },
    })
    // The Settings card links to it.
    const view = await runInstall(context, listExtensionPackagesView({ projectPaths: [] }))
    expect(view.packages.map((summary) => [summary.id, summary.repository])).toEqual([
      ['zipped-ext', 'https://github.com/acme/zipped'],
    ])
    expect(
      await pathExists(path.join(context.directory, 'user-data', '.openwaggle-extension-installs')),
    ).toBe(true)
    expect(
      await fs.readdir(path.join(context.directory, 'user-data', '.openwaggle-extension-installs')),
    ).toEqual([])
  })

  it('accepts a package inside the one top-level folder of the archive, from a relative path', async () => {
    const context = await setupInstallTest()
    await writeZip({
      zipPath: path.join(context.directory, 'nested.zip'),
      files: packageFiles({ id: 'nested-ext' }),
      prefix: 'nested-ext-1.0.0/',
    })

    const result = await runInstall(
      context,
      installExtension({
        source: 'nested.zip',
        scope: GLOBAL_SCOPE,
        workingDirectory: context.directory,
      }),
    )

    expect(result.extension.packagePath).toBe(path.join(context.globalRootPath, 'nested-ext'))
    // No package.json names a repository.
    expect(result.extension.repository).toBeNull()
    expect(
      await pathExists(
        path.join(context.globalRootPath, 'nested-ext', OPENWAGGLE_EXTENSION.MANIFEST_FILE),
      ),
    ).toBe(true)
  })

  it('refuses an archive without a manifest or with an invalid one', async () => {
    const context = await setupInstallTest()
    const missing = path.join(context.directory, 'missing.zip')
    await writeZip({ zipPath: missing, files: { 'README.md': '# not an extension\n' } })
    const invalid = path.join(context.directory, 'invalid.zip')
    await writeZip({
      zipPath: invalid,
      files: { [OPENWAGGLE_EXTENSION.MANIFEST_FILE]: '{"id": "x"' },
    })

    expect(
      await failure(
        runInstall(context, installExtension({ source: missing, scope: GLOBAL_SCOPE })),
      ),
    ).toBe(
      `${missing} is not an OpenWaggle extension: it has no ${OPENWAGGLE_EXTENSION.MANIFEST_FILE} at its top or in its one top-level folder.`,
    )
    expect(
      await failure(
        runInstall(context, installExtension({ source: invalid, scope: GLOBAL_SCOPE })),
      ),
    ).toMatch(
      `${invalid} has an invalid ${OPENWAGGLE_EXTENSION.MANIFEST_FILE}: Invalid manifest JSON`,
    )
    expect(await pathExists(context.globalRootPath)).toBe(false)
  })

  it('refuses an archive entry that leaves the destination, naming the extension archive', async () => {
    const context = await setupInstallTest()
    const zipPath = path.join(context.directory, 'escape.zip')
    await writeZip({ zipPath, files: { '../escape.txt': 'x' } })

    expect(
      await failure(
        runInstall(context, installExtension({ source: zipPath, scope: GLOBAL_SCOPE })),
      ),
    ).toMatch(/^Extension archive contains an unsafe path/)
    expect(await pathExists(path.join(context.directory, 'user-data', 'escape.txt'))).toBe(false)
  })

  it('refuses to overwrite a package placed in the extension folder by hand', async () => {
    const context = await setupInstallTest()
    await writeFiles(
      path.join(context.globalRootPath, 'hand-made'),
      packageFiles({ id: 'hand-made' }),
    )
    const zipPath = path.join(context.directory, 'hand-made.zip')
    await writeZip({ zipPath, files: packageFiles({ id: 'hand-made', version: '2.0.0' }) })

    expect(
      await failure(
        runInstall(context, installExtension({ source: zipPath, scope: GLOBAL_SCOPE })),
      ),
    ).toContain('An extension with the id hand-made is already in this extension folder')
  })

  it('installs into a project when the scope is the project', async () => {
    const context = await setupInstallTest()
    const projectPath = path.join(context.directory, 'project')
    await fs.mkdir(projectPath)
    const scope: ExtensionPackageScope = { kind: 'project', projectPath }
    const zipPath = path.join(context.directory, 'project-ext.zip')
    await writeZip({ zipPath, files: packageFiles({ id: 'project-ext' }) })

    const result = await runInstall(context, installExtension({ source: zipPath, scope }))

    expect(result.extension.packagePath).toBe(
      path.join(projectPath, '.openwaggle', 'extensions', 'project-ext'),
    )
    expect(result.extension.scope).toEqual(scope)
    expect(
      (await runInstall(context, listInstalledExtensions({ scope: GLOBAL_SCOPE }))).extensions,
    ).toEqual([])
  })
})

describe('installing an extension from a folder', () => {
  it('runs it from its own folder under its manifest id, and removing it keeps the folder', async () => {
    const context = await setupInstallTest()
    const folder = path.join(context.directory, 'dev-folder')
    await writeFiles(
      folder,
      packageFiles({
        id: 'linked-ext',
        repository: { type: 'git', url: 'git@github.com:acme/linked.git' },
      }),
    )

    const installed = await runInstall(
      context,
      installExtension({ source: folder, scope: GLOBAL_SCOPE }),
    )

    expect(installed.extension).toMatchObject({
      id: 'linked-ext',
      packagePath: folder,
      source: { kind: 'folder', source: folder, pinned: false },
      repository: 'https://github.com/acme/linked',
      enabled: true,
    })
    expect(await pathExists(path.join(context.globalRootPath, 'linked-ext'))).toBe(false)
    const view = await runInstall(context, listExtensionPackagesView({ projectPaths: [] }))
    expect(view.packages.map((summary) => [summary.id, summary.repository])).toEqual([
      ['linked-ext', 'https://github.com/acme/linked'],
    ])
    const listed = await runInstall(context, listInstalledExtensions({ scope: GLOBAL_SCOPE }))
    expect(listed.extensions.map((extension) => [extension.id, extension.packagePath])).toEqual([
      ['linked-ext', folder],
    ])

    const removed = await runInstall(
      context,
      uninstallExtension({ scope: GLOBAL_SCOPE, extensionId: 'linked-ext' }),
    )

    expect(removed).toMatchObject({ removal: 'unlinked', packagePath: folder })
    expect(await pathExists(path.join(folder, OPENWAGGLE_EXTENSION.MANIFEST_FILE))).toBe(true)
    expect(
      (await runInstall(context, listInstalledExtensions({ scope: GLOBAL_SCOPE }))).extensions,
    ).toEqual([])
  })

  it('names npm: when a missing folder reads like a package name', async () => {
    const context = await setupInstallTest()

    expect(
      await failure(
        runInstall(
          context,
          installExtension({
            source: 'my-extension',
            scope: GLOBAL_SCOPE,
            workingDirectory: context.directory,
          }),
        ),
      ),
    ).toBe(
      `There is no folder at ${path.join(context.directory, 'my-extension')}. For an npm package, write npm:my-extension.`,
    )
  })
})

// Review P2 (Q53): a reinstalled extension asks again before its note links open in other apps.
// Round 2 (P3-1, P3-2): Allows are kept per package, so a project's copy of the same ID is apart.
describe('uninstalling an extension', () => {
  it.each(['global', 'project'] as const)(
    'forgets the note link schemes the person allowed the %s package, and no other package’s',
    async (kind) => {
      const context = await setupInstallTest()
      const folder = path.join(context.directory, 'notebook')
      await writeFiles(folder, packageFiles({ id: 'notebook-ext' }))
      const projectPath = path.join(context.directory, 'project')
      await fs.mkdir(projectPath)
      const scope: ExtensionPackageScope =
        kind === 'global' ? GLOBAL_SCOPE : { kind: 'project', projectPath }
      await runInstall(context, installExtension({ source: folder, scope }))
      const globalKey = 'global:notebook-ext'
      const projectKey = `project:${projectPath}:notebook-ext`
      let settings: Settings = {
        ...DEFAULT_SETTINGS,
        extensionOpenUrlSchemesAllowed: {
          [globalKey]: ['obsidian'],
          [projectKey]: ['logseq'],
          'global:other': ['zotero'],
        },
      }
      const settingsService = fromPartial<SettingsServiceShape>({
        get: () => Effect.sync(() => settings),
        update: (partial: Partial<Settings>) =>
          Effect.sync(() => {
            settings = { ...settings, ...partial }
          }),
      })

      await runInstall(
        context,
        uninstallExtension({ scope, extensionId: 'notebook-ext' }).pipe(
          Effect.provideService(SettingsService, settingsService),
        ),
      )

      const { [kind === 'global' ? globalKey : projectKey]: _forgotten, ...kept } = {
        [globalKey]: ['obsidian'],
        [projectKey]: ['logseq'],
        'global:other': ['zotero'],
      }
      expect(settings.extensionOpenUrlSchemesAllowed).toEqual(kept)
    },
  )
})
