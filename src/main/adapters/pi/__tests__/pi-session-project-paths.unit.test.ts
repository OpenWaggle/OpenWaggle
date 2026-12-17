import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { owningProject, physicalPath, projectLocations } from '../pi-session-project-paths'

let folder: string

beforeEach(() => {
  folder = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'openwaggle-project-paths-')))
})

afterEach(() => {
  rmSync(folder, { recursive: true, force: true })
})

/** Whether the temporary folder's volume finds a name in another letter case, as macOS's does. */
const CASE_INSENSITIVE_VOLUME = existsSync(tmpdir().toUpperCase())

describe('Pi session project paths', () => {
  it('answers the folder a path resolves to, or the path when nothing is there', async () => {
    const missing = path.join(folder, 'missing')

    expect(await physicalPath(folder)).toBe(folder)
    expect(await physicalPath(missing)).toBe(missing)
  })

  // Runs where a case-insensitive volume holds the temporary folder (macOS by default).
  it.runIf(CASE_INSENSITIVE_VOLUME)(
    'matches a project typed in another letter case to the cwd Pi records, as getcwd spells it',
    async () => {
      const project = path.join(folder, 'Projects', 'App')
      mkdirSync(path.join(project, 'Sub'), { recursive: true })
      const typed = project.toLowerCase()

      const projects = await projectLocations([typed])

      expect(projects).toEqual([{ projectPath: typed, physicalPath: project }])
      expect(await physicalPath(typed)).toBe(project)
      expect(owningProject(path.join(project, 'Sub'), projects)).toBe(typed)
    },
  )
})
