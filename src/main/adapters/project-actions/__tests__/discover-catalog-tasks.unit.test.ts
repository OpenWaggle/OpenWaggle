import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { EMPTY_ACTION_MANIFEST } from '../../../domain/project-action-catalog'
import { describe, expect, it } from 'vitest'
import { discoverCatalogTasks } from '../sqlite-action-catalog'
import {
  action,
  catalog,
  installActionCatalogFixture,
  projectPath,
  scope,
  setup,
  shared,
} from './action-catalog.test-harness'

installActionCatalogFixture()

async function packageJson(directory: string, value: unknown) {
  await mkdir(join(projectPath, directory), { recursive: true })
  await writeFile(join(projectPath, directory, 'package.json'), JSON.stringify(value))
}

function frontendTask(task: string) {
  return {
    provider: 'package-script' as const,
    source: 'frontend/package.json',
    directory: 'frontend',
    task,
  }
}

describe('discovery for a saved catalog', () => {
  it('explains the saved actions and preparation steps it leaves out on purpose', async () => {
    await packageJson('.', { scripts: { lint: 'echo lint' } })
    await packageJson('frontend', { scripts: { test: 'vitest', install: 'npm ci' } })
    await shared({
      ...EMPTY_ACTION_MANIFEST,
      actions: [{ ...action, invocation: { type: 'task', task: frontendTask('test') } }],
      profiles: [{ id: 'default', name: 'Default' }],
      preparation: [{ ...setup, invocation: { type: 'task', task: frontendTask('install') } }],
    })

    const discovery = await discoverCatalogTasks(catalog, scope())

    expect(discovery.tasks.map((task) => task.reference.task)).toEqual(['lint'])
    expect(discovery.refused?.map((refused) => refused.reference.task)).toEqual(['test', 'install'])
    expect(discovery.refused?.[0]?.refusal).toEqual({
      type: 'not-a-workspace',
      directory: 'frontend',
      declaredIn: 'package.json',
    })
  })

  it('still lists the tasks when the catalog cannot be read', async () => {
    await packageJson('.', { scripts: { lint: 'echo lint' } })
    const unreadable = { read: () => Promise.reject(new Error('Catalog unreadable')) }
    expect(await discoverCatalogTasks(unreadable, scope())).toEqual({
      tasks: [expect.objectContaining({ reference: expect.objectContaining({ task: 'lint' }) })],
      diagnostics: [],
    })
  })
})
