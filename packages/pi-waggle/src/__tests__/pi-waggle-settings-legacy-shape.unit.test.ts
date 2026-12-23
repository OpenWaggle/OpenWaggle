import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ home: '' }))

vi.mock('node:os', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:os')>()),
  homedir: () => state.home,
}))

import {
  getPiWaggleProjectPresetsPath,
  getPiWaggleProjectSettingsPath,
  readPiWagglePresetsFileData,
} from '../preset-storage.js'
import { loadPiWagglePresetLayers, savePiWagglePreset } from '../presets.js'
import { customPreset } from './pi-waggle-command-harness.js'

async function writeText(filePath: string, text: string) {
  await mkdir(dirname(filePath), { recursive: true })
  await writeFile(filePath, text, 'utf-8')
}

describe('pi-waggle reads a legacy waggle-presets.json that is not a JSON object', () => {
  let root = ''
  let project = ''
  let warn: ReturnType<typeof vi.spyOn>

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'pi-waggle-legacy-shape-'))
    state.home = join(root, 'home')
    project = join(root, 'project')
    await mkdir(project, { recursive: true })
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  })

  afterEach(async () => {
    warn.mockRestore()
    await rm(root, { recursive: true, force: true })
  })

  it.each(['[1, 2]', '"text"', '7', 'null', 'true'])(
    'holds no presets, and warns with its path, when it is %s',
    async (top) => {
      const legacy = getPiWaggleProjectPresetsPath(project)
      await writeText(legacy, top)
      const warned: string[] = []

      const data = await readPiWagglePresetsFileData(legacy, (_message, file) => warned.push(file))

      expect(data).toEqual({ wagglePresets: [], hiddenBuiltInPresetIds: [] })
      expect(warned).toEqual([legacy])
    },
  )

  it('lists the folder as empty, as before ADR 0103, and says which file it skipped', async () => {
    const legacy = getPiWaggleProjectPresetsPath(project)
    await writeText(legacy, '[]')

    const layers = await loadPiWagglePresetLayers(project)

    expect(layers.projectPresets).toEqual([])
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(legacy))
  })

  it('warns once per file in this process, however often the folder is listed', async () => {
    const legacy = getPiWaggleProjectPresetsPath(project)
    await writeText(legacy, '[]')
    const other = join(root, 'other', '.pi', 'waggle-presets.json')
    await writeText(other, '"text"')

    await loadPiWagglePresetLayers(project)
    await loadPiWagglePresetLayers(project)
    await loadPiWagglePresetLayers(project)
    await readPiWagglePresetsFileData(other)
    await readPiWagglePresetsFileData(other)

    const messages: string[] = warn.mock.calls.map((call: readonly unknown[]) => String(call[0]))
    expect(messages.filter((message) => message.includes(legacy))).toHaveLength(1)
    expect(messages.filter((message) => message.includes(other))).toHaveLength(1)
  })

  it('seeds the first write from an empty file instead of failing it, and leaves the file alone', async () => {
    const legacy = getPiWaggleProjectPresetsPath(project)
    await writeText(legacy, '[]')

    await savePiWagglePreset({ cwd: project, scope: 'project', preset: customPreset('a', 'A') })

    const written: unknown = JSON.parse(
      await readFile(getPiWaggleProjectSettingsPath(project), 'utf-8'),
    )
    expect(written).toEqual({ sequential: { presets: [expect.objectContaining({ id: 'a' })] } })
    expect(await readFile(legacy, 'utf-8')).toBe('[]')
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(legacy))
  })

  it('still fails a legacy file that is not JSON', async () => {
    const legacy = getPiWaggleProjectPresetsPath(project)
    await writeText(legacy, '{ nope')

    await expect(readPiWagglePresetsFileData(legacy, () => undefined)).rejects.toThrow()
  })
})
