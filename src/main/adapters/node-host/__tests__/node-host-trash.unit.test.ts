import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { afterEach, describe, expect, it } from 'vitest'
import { runPlatformEffect } from '../../../platform/platform-services'
import {
  fileSystemFailure,
  installFileSystemOverrides,
  restoreNodePlatformServices,
} from '../../../test-support/platform-file-system'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { makeNodeHostOsShell, trashInfoDeletionDate, trashInfoPath } from '../node-host-trash'

const DELETED_AT = new Date(2026, 11, 14, 9, 5, 7)

async function trashFor(platform: NodeJS.Platform, root: string) {
  return runPlatformEffect(
    makeNodeHostOsShell({
      platform,
      homeDirectory: path.join(root, 'home'),
      stateRoot: path.join(root, 'state'),
      now: () => DELETED_AT,
    }),
  )
}

afterEach(restoreNodePlatformServices)

async function item(root: string, name: string, content: string) {
  const target = path.join(root, 'work', name)
  await mkdir(path.dirname(target), { recursive: true })
  await writeFile(target, content)
  return target
}

describe('the trash outside Electron (ADR 0090)', () => {
  it('moves into the freedesktop home trash with an index entry a file manager restores from', async () => {
    const root = await temporaryTestDirectory('node-trash-')
    const shell = await trashFor('linux', root)
    const first = await item(root, 'notes 1%.md', 'one')

    await shell.trashItem(first)
    const second = await item(root, 'notes 1%.md', 'two')
    await shell.trashItem(second)

    const trash = path.join(root, 'home', '.local', 'share', 'Trash')
    expect((await readdir(path.join(trash, 'files'))).toSorted()).toEqual([
      'notes 1%.md',
      'notes 1%.md.2',
    ])
    expect(await readFile(path.join(trash, 'files', 'notes 1%.md.2'), 'utf8')).toBe('two')
    expect(await readFile(path.join(trash, 'info', 'notes 1%.md.trashinfo'), 'utf8')).toBe(
      `[Trash Info]\nPath=${trashInfoPath(first)}\nDeletionDate=2026-12-14T09:05:07\n`,
    )
    await expect(readdir(path.join(root, 'work'))).resolves.toEqual([])
  })

  it.each([
    ['darwin', ['home', '.Trash']],
    ['win32', ['state', 'trash']],
  ] as const)('moves a folder into the %s trash under a free name', async (platform, trashPath) => {
    const root = await temporaryTestDirectory('node-trash-')
    const shell = await trashFor(platform, root)
    const folder = path.join(root, 'work', 'chat')
    await mkdir(folder, { recursive: true })
    await writeFile(path.join(folder, 'a.txt'), 'a')
    await mkdir(path.join(root, ...trashPath, 'chat'), { recursive: true })

    await shell.trashItem(folder)

    expect(await readFile(path.join(root, ...trashPath, 'chat.2', 'a.txt'), 'utf8')).toBe('a')
  })

  it('copies an item across file systems, where a rename fails, and removes the original', async () => {
    const root = await temporaryTestDirectory('node-trash-')
    installFileSystemOverrides({
      rename: (from) =>
        Effect.fail(fileSystemFailure('Unknown', 'rename', { path: from, code: 'EXDEV' })),
    })
    const shell = await trashFor('darwin', root)
    const note = await item(root, 'note.md', 'kept')

    await shell.trashItem(note)

    expect(await readFile(path.join(root, 'home', '.Trash', 'note.md'), 'utf8')).toBe('kept')
    await expect(readdir(path.join(root, 'work'))).resolves.toEqual([])
  })

  it('leaves no index entry when the item cannot be moved', async () => {
    const root = await temporaryTestDirectory('node-trash-')
    const shell = await trashFor('linux', root)

    await expect(shell.trashItem(path.join(root, 'work', 'missing'))).rejects.toThrow()
    await expect(
      readdir(path.join(root, 'home', '.local', 'share', 'Trash', 'info')),
    ).resolves.toEqual([])
  })

  it('writes the freedesktop date and path forms', () => {
    expect(trashInfoDeletionDate(DELETED_AT)).toBe('2026-12-14T09:05:07')
    expect(trashInfoPath('/home/ada/a b/ü.txt')).toBe('/home/ada/a%20b/%C3%BC.txt')
  })
})
