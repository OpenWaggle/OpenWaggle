import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  fileTextIfPresent,
  isExecutablePath,
  pathExists,
  readFileText,
  throughTemporaryFile,
  writeFileAtomically,
} from '../platform-file-access'
import {
  failureCode,
  failureMessage,
  isMissingPath,
  isPlatformFailure,
  withFileSystem,
} from '../../platform/platform-file-errors'
import { runPlatformEffect } from '../../platform/platform-services'

let root = ''

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-platform-file-access-'))
})

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true })
})

async function failureOf(promise: Promise<unknown>) {
  try {
    await promise
  } catch (error) {
    return error
  }
  throw new Error('expected a failure')
}

describe('platform file access', () => {
  it('reads UTF-8 text with its byte order mark, as readFile(file, "utf8") did', async () => {
    const file = path.join(root, 'bom.json')
    await fs.writeFile(file, '\uFEFF{"a":1}')

    await expect(readFileText(file)).resolves.toBe('\uFEFF{"a":1}')
  })

  it('rejects in the system words with the system code, and keeps the reason tag', async () => {
    const file = path.join(root, 'missing.json')
    const error = await failureOf(readFileText(file))

    expect(failureMessage(error)).toBe(`ENOENT: no such file or directory, open '${file}'`)
    expect(error).toMatchObject({ code: 'ENOENT' })
    expect(error instanceof Error && error.message).toBe(
      `ENOENT: no such file or directory, open '${file}'`,
    )
    expect(isPlatformFailure(error, 'NotFound')).toBe(true)
    expect(isMissingPath(error)).toBe(true)
    expect(failureCode(error)).toBe('ENOENT')
  })

  it('reads a file below a file as missing (ENOTDIR)', async () => {
    const file = path.join(root, 'plain')
    await fs.writeFile(file, '')

    const error = await failureOf(readFileText(path.join(file, 'below.json')))
    expect(isMissingPath(error)).toBe(true)
    await expect(runPlatformEffect(fileTextIfPresent(path.join(root, 'nothing')))).resolves.toBe(
      undefined,
    )
  })

  it('answers whether a path exists, and whether it may be run', async () => {
    const script = path.join(root, 'run.sh')
    await fs.writeFile(script, '#!/bin/sh\n')
    const plain = path.join(root, 'plain.txt')
    await fs.writeFile(plain, '')

    await expect(runPlatformEffect(pathExists(script))).resolves.toBe(true)
    await expect(runPlatformEffect(pathExists(path.join(root, 'none')))).resolves.toBe(false)
    if (process.platform !== 'win32') {
      await fs.chmod(script, 0o755)
      await fs.chmod(plain, 0o644)
      await expect(runPlatformEffect(isExecutablePath(script))).resolves.toBe(true)
      await expect(runPlatformEffect(isExecutablePath(plain))).resolves.toBe(false)
    }
    await expect(runPlatformEffect(isExecutablePath(path.join(root, 'none')))).resolves.toBe(false)
  })

  it('replaces a file whole, creating its folder, and leaves no temporary file', async () => {
    const file = path.join(root, 'nested', 'state.json')

    await runPlatformEffect(
      writeFileAtomically(file, '{"v":1}', { mode: 0o600, directoryMode: 0o700 }),
    )
    await runPlatformEffect(writeFileAtomically(file, '{"v":2}', { mode: 0o600 }))

    await expect(fs.readFile(file, 'utf8')).resolves.toBe('{"v":2}')
    await expect(fs.readdir(path.dirname(file))).resolves.toEqual(['state.json'])
    if (process.platform !== 'win32') {
      expect((await fs.stat(file)).mode & 0o777).toBe(0o600)
      expect((await fs.stat(path.dirname(file))).mode & 0o777).toBe(0o700)
    }
  })

  it('removes the temporary file when placing it fails, or always when asked', async () => {
    const file = path.join(root, 'linked.json')
    await fs.writeFile(file, 'old')
    const linkExisting = (target: string) =>
      throughTemporaryFile(file, 'new', { removeAfter: 'failure' }, (files, temporaryPath) =>
        files.link(temporaryPath, target),
      )

    const error = await failureOf(runPlatformEffect(linkExisting(file)))
    expect(isPlatformFailure(error, 'AlreadyExists')).toBe(true)
    await expect(fs.readdir(root)).resolves.toEqual(['linked.json'])

    const copy = path.join(root, 'copy.json')
    await runPlatformEffect(
      throughTemporaryFile(file, 'new', { removeAfter: 'always' }, (files, temporaryPath) =>
        files.link(temporaryPath, copy),
      ),
    )
    await expect(fs.readFile(copy, 'utf8')).resolves.toBe('new')
    expect((await fs.readdir(root)).sort()).toEqual(['copy.json', 'linked.json'])
  })

  it('runs one FileSystem operation from Promise code', async () => {
    await withFileSystem((files) => files.writeFileString(path.join(root, 'a.txt'), 'a'))

    await expect(
      withFileSystem((files) => Effect.map(files.readDirectory(root), (names) => names.sort())),
    ).resolves.toEqual(['a.txt'])
    await expect(
      runPlatformEffect(FileSystem.FileSystem.use((files) => files.exists(root))),
    ).resolves.toBe(true)
  })

  it('words a failure that is not a platform error as itself', () => {
    expect(failureMessage(new Error('plain'))).toBe('plain')
    expect(failureMessage('text')).toBe('text')
  })
})
