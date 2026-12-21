import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  HERMES_MEMORY,
  HERMES_USER,
  OPENCLAW_MEMORY,
  OPENCLAW_USER,
} from '../../../domain/memory/__tests__/note-import.test-support'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import {
  findMemoryImportSources,
  hermesRootFolder,
  MEMORY_IMPORT_FILE_MAX_BYTES,
  readChosenMemoryFile,
} from '../note-import-sources'

async function write(file: string, text: string) {
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, text)
}

describe('findMemoryImportSources', () => {
  it('finds Hermes, each Hermes profile and OpenClaw, with their entry counts, and nothing else', async () => {
    const home = await temporaryTestDirectory('import-home-')
    const hermes = path.join(home, '.hermes')
    const workspace = path.join(home, '.openclaw', 'workspace')
    await write(path.join(hermes, 'memories', 'MEMORY.md'), HERMES_MEMORY)
    await write(path.join(hermes, 'memories', 'USER.md'), HERMES_USER)
    await write(path.join(hermes, 'profiles', 'work', 'memories', 'MEMORY.md'), 'One\n§\nTwo')
    // A deleted profile's tombstone folder, an empty profile and OpenClaw's daily notes are skipped.
    await write(path.join(hermes, 'profiles', '.deleted', 'old'), 'deleted\n')
    await mkdir(path.join(hermes, 'profiles', 'empty'), { recursive: true })
    await write(path.join(workspace, 'MEMORY.md'), OPENCLAW_MEMORY)
    await write(path.join(workspace, 'USER.md'), OPENCLAW_USER)
    await write(path.join(workspace, 'memory', '2026-12-01.md'), '- A daily note\n')
    await write(path.join(home, 'AGENTS.md'), '- Instructions, not notes\n')

    const sources = await findMemoryImportSources({ home, hermesRoot: hermes })

    expect(sources).toEqual([
      {
        tool: 'hermes',
        file: 'MEMORY.md',
        path: path.join(hermes, 'memories', 'MEMORY.md'),
        entries: 3,
      },
      {
        tool: 'hermes',
        file: 'USER.md',
        path: path.join(hermes, 'memories', 'USER.md'),
        entries: 3,
      },
      {
        tool: 'hermes',
        file: 'MEMORY.md',
        profile: 'work',
        path: path.join(hermes, 'profiles', 'work', 'memories', 'MEMORY.md'),
        entries: 2,
      },
      { tool: 'openclaw', file: 'MEMORY.md', path: path.join(workspace, 'MEMORY.md'), entries: 3 },
      { tool: 'openclaw', file: 'USER.md', path: path.join(workspace, 'USER.md'), entries: 4 },
    ])
  })

  it('finds nothing in a home without either tool', async () => {
    const home = await temporaryTestDirectory('import-empty-home-')
    expect(await findMemoryImportSources({ home, hermesRoot: path.join(home, '.hermes') })).toEqual(
      [],
    )
  })
})

describe('hermesRootFolder', () => {
  it.each([
    ['the default home', {}, '/home/sam/.hermes'],
    ['HERMES_HOME', { HERMES_HOME: '/srv/hermes' }, '/srv/hermes'],
    ['a profile named by HERMES_HOME', { HERMES_HOME: '/srv/hermes/profiles/work' }, '/srv/hermes'],
    [
      'a relative HERMES_HOME, which Hermes ignores too',
      { HERMES_HOME: 'hermes' },
      '/home/sam/.hermes',
    ],
  ])('is %s', (_case, environment, root) => {
    expect(hermesRootFolder({ home: '/home/sam', platform: 'darwin', environment })).toBe(root)
  })

  it('is %LOCALAPPDATA%\\hermes on Windows', () => {
    expect(
      hermesRootFolder({
        home: 'C:\\Users\\sam',
        platform: 'win32',
        environment: { LOCALAPPDATA: 'C:\\Users\\sam\\AppData\\Local' },
      }),
    ).toBe(path.join('C:\\Users\\sam\\AppData\\Local', 'hermes'))
  })
})

describe('readChosenMemoryFile', () => {
  it('reads a chosen file with its name, and refuses one that is gone or too large', async () => {
    const folder = await temporaryTestDirectory('import-chosen-')
    const notes = path.join(folder, 'notes.md')
    const large = path.join(folder, 'large.md')
    await write(notes, OPENCLAW_USER)
    await write(large, 'x'.repeat(MEMORY_IMPORT_FILE_MAX_BYTES + 1))

    expect(await readChosenMemoryFile(notes)).toEqual({ name: 'notes.md', text: OPENCLAW_USER })
    await expect(readChosenMemoryFile(path.join(folder, 'gone.md'))).rejects.toThrow(
      'This file is no longer there.',
    )
    await expect(readChosenMemoryFile(large)).rejects.toThrow('larger than 1 MB')
  })
})
