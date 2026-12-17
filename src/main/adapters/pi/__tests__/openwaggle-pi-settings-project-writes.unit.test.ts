import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createOpenWagglePiSettingsManager } from '../openwaggle-pi-settings-storage'

const temporaryDirectories: string[] = []

async function temporaryDirectory(prefix: string) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), prefix))
  temporaryDirectories.push(directory)
  return directory
}

async function writeJson(filePath: string, value: unknown) {
  await fs.mkdir(path.dirname(filePath), { recursive: true })
  await fs.writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

async function readJson(filePath: string) {
  const parsed: unknown = JSON.parse(await fs.readFile(filePath, 'utf8'))
  return parsed
}

function piProjectSettingsPath(projectPath: string) {
  return path.join(projectPath, '.pi', 'settings.json')
}

function openWaggleProjectSettingsPath(projectPath: string) {
  return path.join(projectPath, '.openwaggle', 'settings.json')
}

beforeEach(async () => {
  const home = await temporaryDirectory('openwaggle-pi-project-writes-home-')
  vi.stubEnv('HOME', home)
  vi.stubEnv('PI_CODING_AGENT_DIR', path.join(home, '.pi', 'agent'))
})

afterEach(async () => {
  vi.unstubAllEnvs()
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => fs.rm(directory, { recursive: true, force: true })),
  )
})

describe('OpenWaggle project Pi settings writes', () => {
  it('stores only the changed setting, not what .pi/settings.json already says', async () => {
    const projectPath = await temporaryDirectory('openwaggle-pi-project-writes-')
    await writeJson(piProjectSettingsPath(projectPath), {
      packages: ['git:github.com/example/first-package@v1'],
      theme: 'dark',
    })

    const settings = createOpenWagglePiSettingsManager(projectPath)
    settings.setProjectSkillPaths(['skills/custom'])
    await settings.flush()

    expect(settings.drainErrors()).toEqual([])
    expect(await readJson(openWaggleProjectSettingsPath(projectPath))).toEqual({
      pi: { skills: ['skills/custom'] },
    })
  })

  it('writes a linked .openwaggle/settings.json where it points, and keeps its mode', async () => {
    const projectPath = await temporaryDirectory('openwaggle-pi-project-writes-')
    const dotfiles = await temporaryDirectory('openwaggle-pi-project-writes-dotfiles-')
    const linkedFile = path.join(dotfiles, 'settings.json')
    await writeJson(linkedFile, { pi: { theme: 'dark' } })
    await fs.chmod(linkedFile, 0o640)
    await fs.mkdir(path.join(projectPath, '.openwaggle'))
    await fs.symlink(linkedFile, openWaggleProjectSettingsPath(projectPath))

    const settings = createOpenWagglePiSettingsManager(projectPath)
    settings.setProjectSkillPaths(['skills/custom'])
    await settings.flush()

    expect(settings.drainErrors()).toEqual([])
    expect((await fs.lstat(openWaggleProjectSettingsPath(projectPath))).isSymbolicLink()).toBe(true)
    expect(await readJson(linkedFile)).toEqual({ pi: { theme: 'dark', skills: ['skills/custom'] } })
    expect((await fs.stat(linkedFile)).mode % 0o1000).toBe(0o640)
  })

  it('keeps loading packages added to .pi/settings.json after a project write', async () => {
    const projectPath = await temporaryDirectory('openwaggle-pi-project-writes-')
    await writeJson(piProjectSettingsPath(projectPath), {
      packages: ['git:github.com/example/first-package@v1'],
    })
    const settings = createOpenWagglePiSettingsManager(projectPath)
    settings.setProjectSkillPaths(['skills/custom'])
    await settings.flush()

    await writeJson(piProjectSettingsPath(projectPath), {
      packages: [
        'git:github.com/example/first-package@v1',
        'git:github.com/example/second-package@v1',
      ],
    })

    expect(createOpenWagglePiSettingsManager(projectPath).getProjectSettings().packages).toEqual([
      'git:github.com/example/first-package@v1',
      'git:github.com/example/second-package@v1',
    ])
  })
  it('does not copy a .pi/settings.json list that holds an OpenWaggle resource root', async () => {
    const projectPath = await temporaryDirectory('openwaggle-pi-project-writes-')
    await writeJson(piProjectSettingsPath(projectPath), {
      skills: ['../.agents/skills', 'skills/team'],
    })

    const settings = createOpenWagglePiSettingsManager(projectPath)
    settings.setProjectPackages(['npm:example-package'])
    await settings.flush()

    expect(await readJson(openWaggleProjectSettingsPath(projectPath))).toEqual({
      pi: { packages: ['npm:example-package'] },
    })
  })

  it('does not copy a .pi/settings.json package list that holds an enabled extension package', async () => {
    const projectPath = await temporaryDirectory('openwaggle-pi-project-writes-')
    await writeJson(piProjectSettingsPath(projectPath), {
      packages: ['../extensions/team-extension', 'git:github.com/example/first-package@v1'],
    })
    const options = {
      enabledOpenWaggleExtensionPackagePaths: [
        path.join(projectPath, 'extensions', 'team-extension'),
      ],
    }

    const settings = createOpenWagglePiSettingsManager(projectPath, options)
    settings.setProjectSkillPaths(['skills/custom'])
    await settings.flush()

    expect(await readJson(openWaggleProjectSettingsPath(projectPath))).toEqual({
      pi: { skills: ['skills/custom'] },
    })
  })

  it('stores an emptied list so .pi/settings.json does not bring it back', async () => {
    const projectPath = await temporaryDirectory('openwaggle-pi-project-writes-')
    await writeJson(piProjectSettingsPath(projectPath), { skills: ['skills/team'] })

    const settings = createOpenWagglePiSettingsManager(projectPath)
    settings.setProjectSkillPaths([])
    await settings.flush()

    expect(await readJson(openWaggleProjectSettingsPath(projectPath))).toEqual({
      pi: { skills: [] },
    })
    expect(
      createOpenWagglePiSettingsManager(projectPath).getProjectSettings().skills,
    ).not.toContain('skills/team')
  })

  it('keeps earlier overrides across later project writes', async () => {
    const projectPath = await temporaryDirectory('openwaggle-pi-project-writes-')
    await writeJson(piProjectSettingsPath(projectPath), {
      packages: ['git:github.com/example/first-package@v1'],
    })

    const settings = createOpenWagglePiSettingsManager(projectPath)
    settings.setProjectSkillPaths(['skills/custom'])
    await settings.flush()
    await writeJson(piProjectSettingsPath(projectPath), {
      packages: [
        'git:github.com/example/first-package@v1',
        'git:github.com/example/second-package@v1',
      ],
    })
    const reloaded = createOpenWagglePiSettingsManager(projectPath)
    reloaded.setProjectPromptTemplatePaths(['prompts/custom'])
    await reloaded.flush()

    expect(await readJson(openWaggleProjectSettingsPath(projectPath))).toEqual({
      pi: { skills: ['skills/custom'], prompts: ['prompts/custom'] },
    })
    expect(createOpenWagglePiSettingsManager(projectPath).getProjectSettings().packages).toEqual([
      'git:github.com/example/first-package@v1',
      'git:github.com/example/second-package@v1',
    ])
  })
  it('stores only the added entry when Pi extends a list it read', async () => {
    const projectPath = await temporaryDirectory('openwaggle-pi-project-writes-')
    await writeJson(piProjectSettingsPath(projectPath), {
      skills: ['../.agents/skills', 'skills/team'],
    })

    const settings = createOpenWagglePiSettingsManager(projectPath)
    settings.setProjectSkillPaths([...(settings.getProjectSettings().skills ?? []), 'skills/new'])
    await settings.flush()

    expect(await readJson(openWaggleProjectSettingsPath(projectPath))).toEqual({
      pi: { skills: ['skills/team', 'skills/new'] },
    })
  })

  it('does not copy legacy keys that Pi migrates when it reads .pi/settings.json', async () => {
    const projectPath = await temporaryDirectory('openwaggle-pi-project-writes-')
    await writeJson(piProjectSettingsPath(projectPath), { queueMode: 'all', websockets: true })

    const settings = createOpenWagglePiSettingsManager(projectPath)
    settings.setProjectSkillPaths(['skills/custom'])
    await settings.flush()

    expect(await readJson(openWaggleProjectSettingsPath(projectPath))).toEqual({
      pi: { skills: ['skills/custom'] },
    })
  })

  it('loads the directories of legacy object-form skills in .pi/settings.json', async () => {
    const projectPath = await temporaryDirectory('openwaggle-pi-project-writes-')
    await writeJson(piProjectSettingsPath(projectPath), {
      skills: { customDirectories: ['a'], enableSkillCommands: false },
    })

    const { skills, enableSkillCommands } =
      createOpenWagglePiSettingsManager(projectPath).getProjectSettings()
    expect(skills).toContain('a')
    expect(enableSkillCommands).toBe(false)
  })

  it('does not store legacy object-form skills on an unrelated project write', async () => {
    const projectPath = await temporaryDirectory('openwaggle-pi-project-writes-')
    await writeJson(piProjectSettingsPath(projectPath), {
      skills: { customDirectories: ['a'], enableSkillCommands: false },
    })

    const settings = createOpenWagglePiSettingsManager(projectPath)
    settings.setProjectPackages(['npm:example-package'])
    await settings.flush()

    expect(settings.drainErrors()).toEqual([])
    expect(await readJson(openWaggleProjectSettingsPath(projectPath))).toEqual({
      pi: { packages: ['npm:example-package'] },
    })
    expect(createOpenWagglePiSettingsManager(projectPath).getProjectSettings().skills).toContain(
      'a',
    )
  })

  it('does not copy packages when an excluded source reaches .pi/settings.json later', async () => {
    const projectPath = await temporaryDirectory('openwaggle-pi-project-writes-')
    const excludedSource = 'git:github.com/example/excluded-package@v1'
    await writeJson(piProjectSettingsPath(projectPath), {
      packages: ['git:github.com/example/first-package@v1'],
    })
    const settings = createOpenWagglePiSettingsManager(projectPath, {
      excludedProjectPackageSources: [excludedSource],
    })
    await writeJson(piProjectSettingsPath(projectPath), {
      packages: ['git:github.com/example/first-package@v1', excludedSource],
    })

    settings.setProjectSkillPaths(['skills/custom'])
    await settings.flush()

    expect(await readJson(openWaggleProjectSettingsPath(projectPath))).toEqual({
      pi: { skills: ['skills/custom'] },
    })
  })
  it('loads legacy object-form skills from the pi object of .openwaggle/settings.json', async () => {
    const projectPath = await temporaryDirectory('openwaggle-pi-project-writes-')
    await writeJson(openWaggleProjectSettingsPath(projectPath), {
      pi: { skills: { customDirectories: ['skills/legacy'] } },
    })

    expect(createOpenWagglePiSettingsManager(projectPath).getProjectSettings().skills).toContain(
      'skills/legacy',
    )
  })

  it('lets a legacy key in the pi object override the current key in .pi/settings.json', async () => {
    const projectPath = await temporaryDirectory('openwaggle-pi-project-writes-')
    await writeJson(piProjectSettingsPath(projectPath), { steeringMode: 'one-at-a-time' })
    await writeJson(openWaggleProjectSettingsPath(projectPath), { pi: { queueMode: 'all' } })

    expect(createOpenWagglePiSettingsManager(projectPath).getProjectSettings().steeringMode).toBe(
      'all',
    )
  })
})
