import { mkdir, readFile, realpath, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import type { ActionDefinition, PreparationDefinition } from '@shared/types/action-definitions'
import { describe, expect, it, vi } from 'vitest'
import { resolveOwningProjectPath } from '../../git/owning-project-path'
import { resolveManagedActionLaunch } from '../action-launch-preflight'
import { ManagedWorkspacePreparation } from '../managed-workspace-preparation'
import type { StoredWorkspacePreparation } from '../preparation-persistence'
import {
  action,
  catalog,
  installActionCatalogFixture,
  root,
  rows,
  setup,
} from './action-catalog.test-harness'
import {
  addWorktree,
  commitAll,
  git,
  initRepository,
  put,
  putManifest,
} from './owning-project.test-harness'

installActionCatalogFixture()

const named = (id: string, name: string) => ({ ...action, id, name })
const setupNamed = (command: string) => ({
  ...setup,
  invocation: { type: 'command' as const, command, directory: '.' },
})
const manifest = (
  actions: readonly ActionDefinition[],
  preparation: readonly PreparationDefinition[] = [],
) => ({
  version: 1 as const,
  actions: [...actions],
  profiles: [],
  preparation: [...preparation],
})

const names = (catalogActions: readonly { readonly definition: ActionDefinition }[]) =>
  catalogActions.map(({ definition }) => definition.name)
const commands = (preparation: readonly { readonly definition: PreparationDefinition }[]) =>
  preparation.map(({ definition }) =>
    definition.invocation.type === 'command' ? definition.invocation.command : 'task',
  )

/** A main checkout and a linked worktree whose branch carries a different shared manifest. */
async function repositoryWithWorktree(name = 'repo') {
  const main = join(root, name)
  const worktree = join(root, `${name}-wt`)
  await initRepository(main)
  await putManifest(main, manifest([named('main', 'Main action')], [setupNamed('main setup')]))
  await commitAll(main, 'main manifest')
  await addWorktree(main, worktree, `${name}-feature`)
  await putManifest(
    worktree,
    manifest([named('branch', 'Branch action')], [setupNamed('branch setup')]),
  )
  await commitAll(worktree, 'branch manifest')
  return { main: await realpath(main), worktree: await realpath(worktree) }
}

describe('a repository owns its Project actions across worktrees (ADR 0073)', () => {
  it('lists the main checkout actions and setup for a worktree whose branch carries another file', async () => {
    const { main, worktree } = await repositoryWithWorktree()
    const fromWorktree = await catalog.read({ projectPath: main, workspacePath: worktree })
    const fromMain = await catalog.read({ projectPath: main, workspacePath: main })
    expect(names(fromWorktree.actions)).toEqual(['Main action'])
    expect(commands(fromWorktree.preparation)).toEqual(['main setup'])
    expect(names(fromMain.actions)).toEqual(['Main action'])
    // The private document is the project's: one row, under the main checkout.
    expect([...rows.keys()]).toEqual([main])
  })

  it('shows an uncommitted shared setup of the main checkout in an existing worktree', async () => {
    const { main, worktree } = await repositoryWithWorktree()
    await putManifest(main, manifest([named('main', 'Main action')], [setupNamed('uncommitted')]))
    const read = await catalog.read({ projectPath: main, workspacePath: worktree })
    expect(commands(read.preparation)).toEqual(['uncommitted'])
  })

  it('maps a hand-made worktree opened as its own project to the main checkout', async () => {
    const { main, worktree } = await repositoryWithWorktree()
    const own = await catalog.read({ projectPath: worktree, workspacePath: worktree })
    expect(names(own.actions)).toEqual(['Main action'])
    expect(commands(own.preparation)).toEqual(['main setup'])
    expect([...rows.keys()]).toEqual([main])
    expect(await resolveOwningProjectPath(worktree)).toBe(main)
  })

  it('gives a worktree an updateAvailable snapshot once the main checkout has a setup, and adopts it', async () => {
    const main = join(root, 'repo')
    const worktree = join(root, 'repo-wt')
    await initRepository(main)
    await addWorktree(main, worktree, 'feature')
    const realMain = await realpath(main)
    const realWorktree = await realpath(worktree)
    const storage = new Map<string, StoredWorkspacePreparation>()
    const execute = vi.fn()
    const engine = new ManagedWorkspacePreparation({
      persistence: {
        read: async (id) => storage.get(id) ?? null,
        list: async () => [...storage.values()],
        write: async (state, revision) => {
          if ((storage.get(state.workspaceId)?.revision ?? 0) !== revision) {
            throw new Error('revision conflict')
          }
          storage.set(state.workspaceId, structuredClone(state))
        },
      },
      catalog: (workspace) => catalog.read(workspace),
      execute,
      acquireLiveness: () => () => undefined,
      inspectLinkedWorktree: async () => 'linked',
    })
    const workspace = {
      workspaceId: 'existing',
      projectPath: realMain,
      workspacePath: realWorktree,
    }
    // The worktree existed before the project had a setup: its snapshot holds none.
    const captured = await engine.capture(workspace)
    expect(captured.snapshot.definitions).toEqual([])
    expect(captured.updateAvailable).toBe(false)

    // A setup saved in the main checkout and not committed yet.
    await putManifest(realMain, manifest([], [setupNamed('shared setup')]))
    const stale = await engine.read(workspace)
    expect(stale?.updateAvailable).toBe(true)
    const adopted = await engine.adopt(workspace, captured.revision)
    expect(commands(adopted.snapshot.definitions)).toEqual(['shared setup'])
    expect(adopted.updateAvailable).toBe(false)
    // Adopting never starts setup in an existing workspace.
    expect(adopted.setup.status).toBe('idle')
    expect(execute).not.toHaveBeenCalled()
  })

  it('never shows one repository the private or shared definitions of another', async () => {
    const first = await repositoryWithWorktree('first')
    const second = await repositoryWithWorktree('second')
    // The same ids in both repositories: only the owning project may answer for them.
    await putManifest(
      second.main,
      manifest([named('main', 'Second action')], [setupNamed('second setup')]),
    )
    const firstScope = { projectPath: first.main, workspacePath: first.worktree }
    const secondScope = { projectPath: second.main, workspacePath: second.worktree }
    const initial = await catalog.read(firstScope)
    const privateAction = await catalog.edit(firstScope, initial.revision, {
      type: 'save-action',
      definition: named('private', 'First private'),
      storage: 'local',
    })
    const reviewed = await catalog.edit(firstScope, privateAction.revision, {
      type: 'review-preparation',
      id: 'setup',
      enabled: true,
    })
    expect(reviewed.preparation.map(({ review }) => review)).toEqual(['enabled'])

    const other = await catalog.read(secondScope)
    expect(names(other.actions)).toEqual(['Second action'])
    expect(commands(other.preparation)).toEqual(['second setup'])
    // Same setup id, but the first repository's review does not enable the second's setup.
    expect(other.preparation.map(({ review }) => review)).not.toContain('enabled')
    expect(new Set(rows.keys())).toEqual(new Set([first.main, second.main]))
    // The first repository still answers with its own definitions, private ones included.
    const again = await catalog.read(firstScope)
    expect(names(again.actions)).toEqual(['Main action', 'First private'])
    expect(commands(again.preparation)).toEqual(['main setup'])
  })

  it('keeps a subfolder, a folder outside Git, and a bare repository worktree as their own projects', async () => {
    const { main, worktree } = await repositoryWithWorktree()
    await putManifest(join(main, 'packages/app'), manifest([named('app', 'App action')]))
    await mkdir(join(worktree, 'packages/app'), { recursive: true })
    const subfolder = join(main, 'packages/app')
    const sub = await catalog.read({ projectPath: subfolder, workspacePath: subfolder })
    expect(names(sub.actions)).toEqual(['App action'])
    expect(rows.has(subfolder)).toBe(true)
    expect(rows.has(main)).toBe(false)
    // A subfolder of a linked worktree is the same subfolder of the main checkout.
    expect(await resolveOwningProjectPath(join(worktree, 'packages/app'))).toBe(subfolder)
    const viaWorktree = await catalog.read({
      projectPath: join(worktree, 'packages/app'),
      workspacePath: join(worktree, 'packages/app'),
    })
    expect(names(viaWorktree.actions)).toEqual(['App action'])

    const outside = join(root, 'plain')
    await putManifest(outside, manifest([named('plain', 'Plain action')]))
    const plain = await catalog.read({ projectPath: outside, workspacePath: outside })
    expect(names(plain.actions)).toEqual(['Plain action'])
    expect(await resolveOwningProjectPath(outside)).toBe(await realpath(outside))

    const bare = join(root, 'bare.git')
    const bareWorktree = join(root, 'bare-wt')
    await git(root, 'clone', '-q', '--bare', main, bare)
    await git(bare, 'worktree', 'add', '-q', bareWorktree, 'main')
    const realBareWorktree = await realpath(bareWorktree)
    expect(await resolveOwningProjectPath(bareWorktree)).toBe(realBareWorktree)
    const bareRead = await catalog.read({
      projectPath: realBareWorktree,
      workspacePath: realBareWorktree,
    })
    expect(names(bareRead.actions)).toEqual(['Main action'])
    expect(rows.has(realBareWorktree)).toBe(true)
  })

  it('maps a worktree subfolder that is a symlink in the main checkout to its real folder', async () => {
    const { main, worktree } = await repositoryWithWorktree('linked')
    const target = join(root, 'linked-packages', 'app')
    await mkdir(target, { recursive: true })
    await symlink(target, join(main, 'app'))
    await mkdir(join(worktree, 'app'), { recursive: true })

    // The same key as opening the real folder directly, so one project has one document.
    expect(await resolveOwningProjectPath(join(worktree, 'app'))).toBe(await realpath(target))
  })

  it('saves a shared definition from a worktree session into the main checkout file only', async () => {
    const { main, worktree } = await repositoryWithWorktree()
    const scope = { projectPath: main, workspacePath: worktree }
    const worktreeFile = join(worktree, '.openwaggle/actions.json')
    const before = await readFile(worktreeFile, 'utf8')
    const initial = await catalog.read(scope)
    const saved = await catalog.edit(scope, initial.revision, {
      type: 'save-action',
      definition: named('added', 'Added'),
      storage: 'project',
    })
    expect(names(saved.actions)).toEqual(['Main action', 'Added'])
    expect(await readFile(join(main, '.openwaggle/actions.json'), 'utf8')).toContain('Added')
    expect(await readFile(worktreeFile, 'utf8')).toBe(before)
    // The recovery directory is the main checkout's, and the worktree gains none.
    await expect(
      readFile(join(worktree, '.openwaggle/action-recovery/README.md')),
    ).rejects.toThrow()
    expect(await readFile(join(main, '.openwaggle/action-recovery/README.md'), 'utf8')).toContain(
      'recovery',
    )
    expect(rows.get(main)?.state.pending).toBeNull()
    expect(await git(worktree, 'status', '--porcelain')).toBe('')
  })

  it('resolves a task reference from the session workspace, not the main checkout', async () => {
    const { main, worktree } = await repositoryWithWorktree()
    const task: ActionDefinition = {
      ...action,
      id: 'dev',
      name: 'Dev',
      invocation: {
        type: 'task',
        task: { provider: 'package-script', source: 'package.json', directory: '.', task: 'dev' },
      },
    }
    await putManifest(main, manifest([task]))
    await put(main, 'package.json', JSON.stringify({ packageManager: 'pnpm@11.15.1', scripts: {} }))
    await put(
      worktree,
      'package.json',
      JSON.stringify({ packageManager: 'pnpm@11.15.1', scripts: { dev: 'vite' } }),
    )
    const launch = (workspacePath: string) =>
      resolveManagedActionLaunch(
        {
          workspace: { workspaceId: 'workspace', projectPath: main, workspacePath },
          actionId: 'dev',
          requestId: 'request',
        },
        {
          catalog: (scope) => catalog.read(scope),
          environment: async () => ({}),
          runner: { validate: async () => undefined, start: vi.fn() },
        },
      )
    // The branch's script is found and runs in the worktree.
    const fromWorktree = await launch(worktree)
    expect(fromWorktree.invocation).toMatchObject({ type: 'executable', cwd: worktree })
    // The main checkout has no such script, so the action is unavailable there.
    await expect(launch(main)).rejects.toThrow('Task unavailable')
    // And a script the branch removed makes it unavailable in that worktree only.
    await put(
      worktree,
      'package.json',
      JSON.stringify({ packageManager: 'pnpm@11.15.1', scripts: {} }),
    )
    await put(
      main,
      'package.json',
      JSON.stringify({ packageManager: 'pnpm@11.15.1', scripts: { dev: 'vite' } }),
    )
    await expect(launch(worktree)).rejects.toThrow('Task unavailable')
    expect((await launch(main)).invocation).toMatchObject({ cwd: main })
  })
})
