import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { onTestFinished } from 'vitest'
import { installScriptFixture, PI_EXTENSION } from '../../../test-support/script-fixtures'
import { createPiRuntimeServices } from '../pi-provider-catalog'

export { fs, path }

/** A temporary project removed when the calling test finishes. */
export async function createTempProject() {
  const projectPath = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-pi-skills-'))
  onTestFinished(() => fs.rm(projectPath, { recursive: true, force: true }))
  return projectPath
}

export async function writeSkill(projectPath: string, root: string, id: string) {
  const skillDir = path.join(projectPath, root, 'skills', id)
  await fs.mkdir(skillDir, { recursive: true })
  const skillPath = path.join(skillDir, 'SKILL.md')
  await fs.writeFile(
    skillPath,
    `---\nname: ${id}\ndescription: ${id} instructions\n---\n\n# ${id}\n`,
    'utf8',
  )
  return skillPath
}

export async function writeJson(filePath: string, value: unknown) {
  await fs.mkdir(path.dirname(filePath), { recursive: true })
  await fs.writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

/** Installs the offline provider extension at `file`, registering `providerId`. */
function installProviderExtension(file: string, providerId: string) {
  return installScriptFixture(PI_EXTENSION.provider, file, { providerId })
}

export function writeProviderExtension(projectPath: string, providerId: string) {
  return installProviderExtension(
    path.join(projectPath, '.pi', 'extensions', `${providerId}.js`),
    providerId,
  )
}

export async function writeProviderPackage(
  baseDir: string,
  packageSource: string,
  providerId: string,
) {
  const packageDir = path.join(baseDir, packageSource)
  await writeJson(path.join(packageDir, 'package.json'), {
    pi: {
      extensions: ['extensions/provider.js'],
    },
  })
  await installProviderExtension(path.join(packageDir, 'extensions', 'provider.js'), providerId)
}

export async function writeNpmProviderPackage(
  agentDir: string,
  packageName: string,
  version: string,
  providerId: string,
) {
  const packageDir = path.join(agentDir, 'npm', 'node_modules', packageName)
  await writeJson(path.join(packageDir, 'package.json'), {
    name: packageName,
    version,
    pi: {
      extensions: ['extensions/provider.js'],
    },
  })
  await installProviderExtension(path.join(packageDir, 'extensions', 'provider.js'), providerId)
}

export async function writeThrowingProviderPackage(baseDir: string, packageSource: string) {
  const packageDir = path.join(baseDir, packageSource)
  await writeJson(path.join(packageDir, 'package.json'), {
    pi: {
      extensions: ['extensions/provider.js'],
    },
  })
  await installScriptFixture(
    PI_EXTENSION.throwingProvider,
    path.join(packageDir, 'extensions', 'provider.js'),
  )
}

export function loadedSkillPaths(projectPath: string) {
  return createPiRuntimeServices(projectPath).then((services) =>
    services.resourceLoader.getSkills().skills.map((skill) => skill.filePath),
  )
}
