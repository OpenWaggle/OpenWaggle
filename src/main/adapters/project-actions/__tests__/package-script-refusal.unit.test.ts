import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { ProjectTaskReference } from '@shared/types/action-definitions'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { discoverProjectTasks, resolveActionInvocation } from '../task-discovery'

let root: string
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'openwaggle-package-refusal-')))
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

async function put(file: string, content: string) {
  await mkdir(dirname(join(root, file)), { recursive: true })
  await writeFile(join(root, file), content)
}

function json(file: string, value: unknown) {
  return put(file, JSON.stringify(value))
}

function frontendTask(task = 'test') {
  return {
    provider: 'package-script',
    source: 'frontend/package.json',
    directory: 'frontend',
    task,
  } satisfies ProjectTaskReference
}

/** The directories of the tasks a full discovery lists, so a refusal can be shown to change none. */
async function listedDirectories() {
  return (await discoverProjectTasks(root)).tasks.map((task) => task.reference.directory)
}

describe('a package script outside the declared workspaces', () => {
  it('is refused with a not-a-workspace reason and is still not listed or runnable', async () => {
    await json('package.json', { scripts: { lint: 'echo lint' } })
    await json('frontend/package.json', { scripts: { test: 'vitest', dev: 'vite' } })
    const reference = frontendTask()

    const discovery = await discoverProjectTasks(root, [reference])
    expect(discovery.tasks.map((task) => task.reference.directory)).toEqual(['.'])
    expect(discovery.refused).toEqual([
      {
        reference,
        refusal: { type: 'not-a-workspace', directory: 'frontend', declaredIn: 'package.json' },
      },
    ])
    await expect(resolveActionInvocation(root, { type: 'task', task: reference })).rejects.toThrow(
      'Task unavailable: frontend/package.json · test. frontend is not a workspace of this project. Add it to "workspaces" in package.json to run its scripts.',
    )
  })

  it('names pnpm-workspace.yaml for a pnpm project, with or without the file', async () => {
    await json('package.json', { packageManager: 'pnpm@11.15.1', scripts: {} })
    await json('frontend/package.json', { scripts: { test: 'vitest' } })
    const reference = frontendTask()
    expect((await discoverProjectTasks(root, [reference])).refused?.[0]?.refusal).toEqual({
      type: 'not-a-workspace',
      directory: 'frontend',
      declaredIn: 'pnpm-workspace.yaml',
    })

    await json('package.json', { scripts: {} })
    await put('pnpm-workspace.yaml', "packages:\n  - 'packages/*'\n")
    await expect(resolveActionInvocation(root, { type: 'task', task: reference })).rejects.toThrow(
      'Add it to "packages" in pnpm-workspace.yaml to run its scripts.',
    )
  })

  it('names package.json when a pnpm project lists its workspaces there', async () => {
    await json('package.json', { packageManager: 'pnpm@11.15.1', workspaces: ['packages/*'] })
    await json('frontend/package.json', { scripts: { test: 'vitest' } })
    expect(
      (await discoverProjectTasks(root, [frontendTask()])).refused?.[0]?.refusal.declaredIn,
    ).toBe('package.json')
  })

  it('names the exclusion that leaves a matching folder out', async () => {
    await json('package.json', { workspaces: ['*', '!frontend'] })
    await json('frontend/package.json', { scripts: { test: 'vitest' } })
    const reference = frontendTask()
    expect((await discoverProjectTasks(root, [reference])).refused?.[0]?.refusal).toEqual({
      type: 'not-a-workspace',
      directory: 'frontend',
      declaredIn: 'package.json',
      excludedBy: '!frontend',
    })
    await expect(resolveActionInvocation(root, { type: 'task', task: reference })).rejects.toThrow(
      'frontend is not a workspace of this project, because "!frontend" in package.json leaves it out. Remove that pattern to run its scripts.',
    )
    expect(await listedDirectories()).toEqual([])
  })

  it('gives no reason for a script or package.json that really disappeared', async () => {
    await json('package.json', { scripts: {} })
    await json('frontend/package.json', { scripts: { build: 'vite build' } })
    const missingScript = frontendTask('test')
    const missingFile = { ...frontendTask(), source: 'web/package.json', directory: 'web' }

    const discovery = await discoverProjectTasks(root, [missingScript, missingFile])
    expect(discovery.refused).toBeUndefined()
    await expect(
      resolveActionInvocation(root, { type: 'task', task: missingScript }),
    ).rejects.toThrow(/^Task unavailable: frontend\/package\.json · test\.$/)
    await expect(
      resolveActionInvocation(root, { type: 'task', task: missingFile }),
    ).rejects.toThrow(/^Task unavailable: web\/package\.json · test\.$/)
  })

  it('gives no reason for a package.json outside the workspaces that cannot be read', async () => {
    await json('package.json', { scripts: {} })
    await put('frontend/package.json', '{ "scripts": ')
    const reference = frontendTask()
    expect((await discoverProjectTasks(root, [reference])).refused).toBeUndefined()
    await expect(resolveActionInvocation(root, { type: 'task', task: reference })).rejects.toThrow(
      /^Task unavailable: frontend\/package\.json · test\.$/,
    )
  })

  it('explains nothing for a saved task discovery lists', async () => {
    await json('package.json', { workspaces: ['frontend'] })
    await json('frontend/package.json', { scripts: { test: 'vitest' } })
    const discovery = await discoverProjectTasks(root, [frontendTask(), frontendTask()])
    expect(discovery.tasks.map((task) => task.reference)).toEqual([frontendTask()])
    expect(discovery.refused).toBeUndefined()
  })
})
