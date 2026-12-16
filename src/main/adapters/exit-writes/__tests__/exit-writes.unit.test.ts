import fs from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { removeFileBeforeExit, replaceFileBeforeExit } from '../exit-writes'

const PRIVATE_FILE_MODE = 0o600

describe('writes before the process exits', () => {
  it('replaces a file in a folder it creates and leaves no temporary file', async () => {
    const root = await temporaryTestDirectory('ow-exit-writes-')
    const filePath = path.join(root, 'nested', 'state.json')

    replaceFileBeforeExit(filePath, '{"count":1}', {
      temporaryPath: `${filePath}.exit.tmp`,
      mode: PRIVATE_FILE_MODE,
    })
    replaceFileBeforeExit(filePath, '{"count":2}', {
      temporaryPath: `${filePath}.exit.tmp`,
      mode: PRIVATE_FILE_MODE,
    })

    expect(await fs.readFile(filePath, 'utf8')).toBe('{"count":2}')
    expect(await fs.readdir(path.dirname(filePath))).toEqual(['state.json'])
    if (process.platform !== 'win32') {
      expect((await fs.stat(filePath)).mode & 0o777).toBe(PRIVATE_FILE_MODE)
    }
  })

  it('throws when the file cannot be replaced, and removes its temporary file', async () => {
    const root = await temporaryTestDirectory('ow-exit-writes-')
    const filePath = path.join(root, 'state.json')
    // A folder where the file should be makes the rename fail.
    await fs.mkdir(path.join(filePath, 'occupied'), { recursive: true })

    expect(() =>
      replaceFileBeforeExit(filePath, '{}', { temporaryPath: `${filePath}.exit.tmp` }),
    ).toThrow()
    expect((await fs.readdir(root)).sort()).toEqual(['state.json'])
  })

  it('removes a file, and reads nothing there as removed', async () => {
    const root = await temporaryTestDirectory('ow-exit-writes-')
    const filePath = path.join(root, 'state.json')
    await fs.writeFile(filePath, '{}')

    expect(removeFileBeforeExit(filePath)).toBe(true)
    expect(removeFileBeforeExit(filePath)).toBe(true)
    await expect(fs.stat(filePath)).rejects.toMatchObject({ code: 'ENOENT' })
  })
})
