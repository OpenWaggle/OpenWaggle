import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  applySyntaxThemePreview,
  listInstalledSyntaxThemes,
  parseSyntaxThemeSource,
  removeInstalledSyntaxTheme,
} from '../syntax-theme-import'
import {
  fileSystemFailure,
  installFileSystemOverrides,
  restoreNodePlatformServices,
} from '../../test-support/platform-file-system'

/** Holds an install's copy of the library until `continueApply` resolves. */
function pauseAfterCopy(copyCompleted: PromiseWithResolvers<void>, continueApply: Promise<void>) {
  installFileSystemOverrides((node) => ({
    copy: (source, destination, options) =>
      node.copy(source, destination, options).pipe(
        Effect.tap(() => Effect.sync(() => copyCompleted.resolve())),
        Effect.andThen(Effect.promise(() => continueApply)),
      ),
  }))
}

function theme(label: string, foreground: string) {
  return {
    name: label,
    type: 'dark',
    colors: { 'editor.background': '#101010' },
    tokenColors: [{ scope: 'keyword', settings: { foreground } }],
  }
}

describe('syntax resource persistence concurrency', () => {
  let temporaryRoot = ''
  let resourcesDirectory = ''

  beforeEach(async () => {
    temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-syntax-concurrency-'))
    resourcesDirectory = path.join(temporaryRoot, 'installed')
  })

  afterEach(async () => {
    restoreNodePlatformServices()
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  it('serializes apply and remove operations for the same resource directory', async () => {
    const firstPath = path.join(temporaryRoot, 'first.json')
    const secondPath = path.join(temporaryRoot, 'second.json')
    await fs.writeFile(firstPath, JSON.stringify(theme('First', '#111111')))
    await fs.writeFile(secondPath, JSON.stringify(theme('Second', '#222222')))
    const firstCatalog = await parseSyntaxThemeSource(firstPath, 'user')
    const secondCatalog = await parseSyntaxThemeSource(secondPath, 'user')
    await applySyntaxThemePreview(resourcesDirectory, {
      token: 'first',
      sourcePath: firstPath,
      ...firstCatalog,
      replacements: [],
      warnings: [],
    })
    const firstId = firstCatalog.themes[0]?.id
    if (!firstId) throw new Error('Expected the first imported theme identity.')

    const copyCompleted = Promise.withResolvers<void>()
    const continueApply = Promise.withResolvers<void>()
    pauseAfterCopy(copyCompleted, continueApply.promise)

    const applyPromise = applySyntaxThemePreview(resourcesDirectory, {
      token: 'second',
      sourcePath: secondPath,
      ...secondCatalog,
      replacements: [],
      warnings: [],
    })
    await copyCompleted.promise
    const removePromise = removeInstalledSyntaxTheme(resourcesDirectory, firstId)
    continueApply.resolve()
    await Promise.all([applyPromise, removePromise])

    await expect(listInstalledSyntaxThemes(resourcesDirectory)).resolves.toMatchObject({
      themes: [{ label: 'Second' }],
    })
  })

  it('serializes catalog reads with resource-directory mutations', async () => {
    const firstPath = path.join(temporaryRoot, 'first.json')
    const secondPath = path.join(temporaryRoot, 'second.json')
    await fs.writeFile(firstPath, JSON.stringify(theme('First', '#111111')))
    await fs.writeFile(secondPath, JSON.stringify(theme('Second', '#222222')))
    const firstCatalog = await parseSyntaxThemeSource(firstPath, 'user')
    const secondCatalog = await parseSyntaxThemeSource(secondPath, 'user')
    await applySyntaxThemePreview(resourcesDirectory, {
      token: 'first',
      sourcePath: firstPath,
      ...firstCatalog,
      replacements: [],
      warnings: [],
    })

    const copyCompleted = Promise.withResolvers<void>()
    const continueApply = Promise.withResolvers<void>()
    pauseAfterCopy(copyCompleted, continueApply.promise)

    const applyPromise = applySyntaxThemePreview(resourcesDirectory, {
      token: 'second',
      sourcePath: secondPath,
      ...secondCatalog,
      replacements: [],
      warnings: [],
    })
    await copyCompleted.promise
    let listSettled = false
    const listPromise = listInstalledSyntaxThemes(resourcesDirectory).finally(() => {
      listSettled = true
    })
    await Promise.resolve()
    expect(listSettled).toBe(false)

    continueApply.resolve()
    await applyPromise
    const listed = await listPromise
    expect(listed.themes.map((resource) => resource.label).sort()).toEqual(['First', 'Second'])
  })

  it('retains and reports the backup when installation and rollback both fail', async () => {
    const firstPath = path.join(temporaryRoot, 'first.json')
    const replacementPath = path.join(temporaryRoot, 'replacement.json')
    await fs.writeFile(firstPath, JSON.stringify(theme('First', '#111111')))
    await fs.writeFile(replacementPath, JSON.stringify(theme('Replacement', '#222222')))
    const firstCatalog = await parseSyntaxThemeSource(firstPath, 'user')
    const replacementCatalog = await parseSyntaxThemeSource(replacementPath, 'user')
    await applySyntaxThemePreview(resourcesDirectory, {
      token: 'first',
      sourcePath: firstPath,
      ...firstCatalog,
      replacements: [],
      warnings: [],
    })

    let backupDirectory = ''
    installFileSystemOverrides((node) => ({
      rename: (sourcePath, destinationPath) => {
        const intoLibrary = destinationPath === resourcesDirectory
        if (intoLibrary && sourcePath.startsWith(`${resourcesDirectory}.staging-`)) {
          return Effect.fail(fileSystemFailure('Unknown', 'rename', { path: sourcePath }))
        }
        if (intoLibrary && sourcePath === backupDirectory) {
          return Effect.fail(fileSystemFailure('Busy', 'rename', { path: sourcePath }))
        }
        if (
          sourcePath === resourcesDirectory &&
          destinationPath.startsWith(`${resourcesDirectory}.backup-`)
        ) {
          backupDirectory = destinationPath
        }
        return node.rename(sourcePath, destinationPath)
      },
    }))

    await expect(
      applySyntaxThemePreview(resourcesDirectory, {
        token: 'replacement',
        sourcePath: replacementPath,
        ...replacementCatalog,
        replacements: [],
        warnings: [],
      }),
    ).rejects.toThrow('previous library was retained at')

    expect(backupDirectory).not.toBe('')
    await expect(listInstalledSyntaxThemes(backupDirectory)).resolves.toMatchObject({
      themes: [{ label: 'First' }],
    })
  })
})
