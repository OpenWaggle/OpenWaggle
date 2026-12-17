import { spawnSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { parseSyntaxThemeSource } from '../syntax-theme-import'

const THEME = {
  name: 'Linked',
  type: 'dark',
  colors: { 'editor.background': '#101010' },
  tokenColors: [{ scope: 'keyword', settings: { foreground: '#ff0000' } }],
}

// An imported theme may be a link the person chose; it is read from where the link points, and a
// FIFO in its place is refused without waiting for a writer.
describe('syntax theme import source file', () => {
  let temporaryRoot = ''

  beforeEach(async () => {
    temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-syntax-source-'))
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  // Runs off Windows, where making a symbolic link needs Developer Mode.
  it.skipIf(process.platform === 'win32')('reads a theme through a symbolic link', async () => {
    const themePath = path.join(temporaryRoot, 'theme.json')
    const linkPath = path.join(temporaryRoot, 'linked.json')
    await fs.writeFile(themePath, JSON.stringify(THEME))
    await fs.symlink(themePath, linkPath)

    const catalog = await parseSyntaxThemeSource(linkPath, 'user')

    expect(catalog.themes.map((resource) => resource.label)).toEqual(['Linked'])
  })

  // Runs off Windows, where making a symbolic link needs Developer Mode.
  it.skipIf(process.platform === 'win32')(
    'follows an include linked to a file inside the theme folder',
    async () => {
      const themes = path.join(temporaryRoot, 'themes')
      await fs.mkdir(path.join(themes, 'bases'), { recursive: true })
      await fs.writeFile(path.join(themes, 'bases', 'base.json'), JSON.stringify(THEME))
      await fs.symlink(path.join(themes, 'bases', 'base.json'), path.join(themes, 'base-link.json'))
      const childPath = path.join(themes, 'child.json')
      await fs.writeFile(childPath, JSON.stringify({ name: 'Child', include: './base-link.json' }))

      const catalog = await parseSyntaxThemeSource(childPath, 'user')

      expect(catalog.themes[0]?.theme.settings).toHaveLength(1)
    },
  )

  // Runs off Windows, which has no FIFO in its file system.
  it.skipIf(process.platform === 'win32')(
    'refuses a FIFO theme source without waiting for a writer',
    async () => {
      const fifoPath = path.join(temporaryRoot, 'theme.json')
      expect(spawnSync('mkfifo', [fifoPath]).status).toBe(0)

      await expect(parseSyntaxThemeSource(fifoPath, 'user')).rejects.toThrow(
        'Theme import source must be a file.',
      )
    },
    5_000,
  )
})
