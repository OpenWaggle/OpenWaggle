import { mkdtemp, readFile, realpath, rm, symlink, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { prepareSampleProject } from '../sample-project'
import { SAMPLE_PROJECT_FILES } from '../sample-project-files'

let userData: string

describe('prepareSampleProject', () => {
  beforeEach(async () => {
    userData = await realpath(await mkdtemp(path.join(tmpdir(), 'openwaggle-sample-')))
  })

  afterEach(async () => {
    await rm(userData, { recursive: true, force: true })
  })

  it('writes every file of the sample under the data folder', async () => {
    const root = await prepareSampleProject(userData)

    expect(root).toBe(path.join(userData, 'sample-projects', 'openwaggle-sample'))
    for (const [file, content] of Object.entries(SAMPLE_PROJECT_FILES)) {
      expect(await readFile(path.join(root, file), 'utf8')).toBe(content)
    }
  })

  it('returns the real path of a data folder reached through a symlink', async () => {
    const linked = path.join(userData, 'linked')
    await symlink(userData, linked)

    expect(await prepareSampleProject(linked)).toBe(
      path.join(userData, 'sample-projects', 'openwaggle-sample'),
    )
  })

  it('keeps changes made to a sample opened before, and restores a deleted file', async () => {
    const root = await prepareSampleProject(userData)
    await writeFile(path.join(root, 'src/cart.js'), 'fixed by the agent')
    await unlink(path.join(root, 'README.md'))

    await prepareSampleProject(userData)

    expect(await readFile(path.join(root, 'src/cart.js'), 'utf8')).toBe('fixed by the agent')
    expect(await readFile(path.join(root, 'README.md'), 'utf8')).toBe(
      SAMPLE_PROJECT_FILES['README.md'],
    )
  })
})
