import { lstat, mkdir, readFile, rename, rm, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { EMPTY_ACTION_MANIFEST } from '../../../domain/project-action-catalog'
import { createActionCatalog } from '../action-catalog'
import { createActionPublication } from '../action-publication-files'
import {
  action,
  catalog,
  failPublicationBeforeWrite,
  installActionCatalogFixture,
  persistence,
  projectPath,
  root,
  rows,
  shared,
  workspaces,
} from './action-catalog.test-harness'

installActionCatalogFixture()

/**
 * The Session works in a worktree-like folder, but a shared definition is published into the
 * project that owns it (ADR 0073), so the journal and every identity check below concern the
 * project folder. Returns that folder.
 */
const sessionPath = () => join(root, 'worktree')
const sessionScope = () => ({ projectPath, workspacePath: sessionPath() })

async function interruptPublication() {
  await mkdir(sessionPath())
  const workspace = sessionScope()
  workspaces.set(projectPath, { id: 'original', ready: true })
  const initial = await catalog.read(workspace)
  const personal = await catalog.edit(workspace, initial.revision, {
    type: 'save-action',
    definition: action,
    storage: 'local',
  })
  failPublicationBeforeWrite()
  await expect(
    catalog.edit(workspace, personal.revision, {
      type: 'move-definition',
      collection: 'actions',
      id: action.id,
      storage: 'project',
    }),
  ).rejects.toThrow('Simulated crash before publishing')
  return projectPath
}

async function expectRetainedDraft(workspacePath: string) {
  const before = structuredClone(rows.get(projectPath))
  const recovered = await createActionCatalog(persistence).read(sessionScope())
  expect(rows.get(projectPath)).toEqual(before)
  expect(recovered.actions).toEqual([{ source: 'local', definition: action }])
  expect(recovered.pendingPublication).toMatchObject({
    projectDraft: { actions: [action] },
    localDraft: { actions: [] },
  })
  expect(recovered.pendingPublication).not.toHaveProperty('workspacePath')
  expect(recovered.pendingPublication?.recoveryPath).toMatch(
    /^\.openwaggle[\\/]action-recovery[\\/]/,
  )
  expect(recovered.pendingPublication?.recoveryPath).not.toContain(workspacePath)
  return recovered
}

describe('publication workspace identity', () => {
  it('resumes a journal before the file write when the same workspace still exists', async () => {
    const workspacePath = await interruptPublication()
    await createActionCatalog(persistence).read(sessionScope())
    expect(rows.get(projectPath)?.state.pending).toBeNull()
    expect(await readFile(join(workspacePath, '.openwaggle/actions.json'), 'utf8')).toContain(
      'pnpm test',
    )
  })

  it('resumes a journal after a reboot renumbers the volume device', async () => {
    const workspacePath = await interruptPublication()
    const stored = rows.get(projectPath)
    const pending = stored?.state.pending
    if (!stored || !pending?.publication || !pending.workspaceIdentity) {
      throw new Error('missing publication journal')
    }
    // macOS renumbers APFS volumes at mount, so st_dev journaled before a reboot differs.
    rows.set(projectPath, {
      ...stored,
      state: {
        ...stored.state,
        pending: {
          ...pending,
          publication: { ...pending.publication, device: '999999999' },
          workspaceIdentity: { ...pending.workspaceIdentity, device: '999999999' },
        },
      },
    })
    await createActionCatalog(persistence).read(sessionScope())
    expect(rows.get(projectPath)?.state.pending).toBeNull()
    expect(await readFile(join(workspacePath, '.openwaggle/actions.json'), 'utf8')).toContain(
      'pnpm test',
    )
  })

  it('keeps a missing project folder absent and its drafts in local storage', async () => {
    const workspacePath = await interruptPublication()
    const before = structuredClone(rows.get(projectPath))
    await rm(workspacePath, { recursive: true })
    await expect(catalog.read(sessionScope())).rejects.toMatchObject({
      reason: { _tag: 'NotFound' },
    })
    expect(rows.get(projectPath)).toEqual(before)
    await expect(lstat(workspacePath)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('exposes retained drafts through the project catalog and lets them be discarded', async () => {
    const workspacePath = await interruptPublication()
    await rename(workspacePath, join(root, 'original-project'))
    await mkdir(workspacePath)
    const recovered = await expectRetainedDraft(workspacePath)
    const discarded = await catalog.edit(sessionScope(), recovered.revision, {
      type: 'discard-publication',
    })
    expect(discarded.pendingPublication).toBeUndefined()
    expect(discarded.actions).toEqual(recovered.actions)
  })

  it('does not publish into a replacement directory at the saved path', async () => {
    const workspacePath = await interruptPublication()
    const moved = join(root, 'original-project')
    await rename(workspacePath, moved)
    await mkdir(workspacePath)
    await expectRetainedDraft(workspacePath)
    await expect(lstat(join(workspacePath, '.openwaggle/actions.json'))).rejects.toMatchObject({
      code: 'ENOENT',
    })
    await expect(lstat(join(moved, '.openwaggle/actions.json'))).rejects.toMatchObject({
      code: 'ENOENT',
    })
  })

  it('does not publish through a symlink that replaced the saved path', async () => {
    const workspacePath = await interruptPublication()
    const moved = join(root, 'original-project')
    await rename(workspacePath, moved)
    await symlink(moved, workspacePath, 'dir')
    const before = structuredClone(rows.get(projectPath))
    // The project is the folder the link resolves to: a different one, with its own storage row.
    const resolved = await createActionCatalog(persistence).read(sessionScope())
    expect(resolved.actions).toEqual([])
    expect(resolved.pendingPublication).toBeUndefined()
    expect(rows.get(projectPath)).toEqual(before)
    await expect(lstat(join(moved, '.openwaggle/actions.json'))).rejects.toMatchObject({
      code: 'ENOENT',
    })
  })

  it.each(['deleted', 'releasing', 'replaced'] as const)(
    'retains drafts when the resource is %s but its directory remains',
    async (state) => {
      const workspacePath = await interruptPublication()
      if (state === 'deleted') workspaces.delete(workspacePath)
      else {
        workspaces.set(workspacePath, {
          id: state === 'replaced' ? 'new-owner' : 'original',
          ready: state === 'replaced',
        })
      }
      await expectRetainedDraft(workspacePath)
      await expect(lstat(join(workspacePath, '.openwaggle/actions.json'))).rejects.toMatchObject({
        code: 'ENOENT',
      })
    },
  )

  it('does not complete a journal against matching content in a replacement checkout', async () => {
    const workspacePath = await interruptPublication()
    await rename(workspacePath, join(root, 'previous-project'))
    await mkdir(workspacePath)
    await shared({ ...EMPTY_ACTION_MANIFEST, actions: [action] }, workspacePath)
    const before = structuredClone(rows.get(projectPath))
    const recovered = await createActionCatalog(persistence).read(sessionScope())
    // The replacement's own file is read as shared configuration, but the journal stays open.
    expect(rows.get(projectPath)).toEqual(before)
    expect(recovered.pendingPublication).toMatchObject({ projectDraft: { actions: [action] } })
  })

  it('retains an older journal that cannot prove the original workspace identity', async () => {
    const workspacePath = await interruptPublication()
    const stored = rows.get(projectPath)
    if (!stored?.state.pending) throw new Error('Missing pending publication')
    const { workspaceIdentity: _identity, ...pending } = stored.state.pending
    rows.set(projectPath, { ...stored, state: { ...stored.state, pending } })
    await expectRetainedDraft(workspacePath)
    await expect(lstat(join(workspacePath, '.openwaggle/actions.json'))).rejects.toMatchObject({
      code: 'ENOENT',
    })
  })

  it('cannot recreate a root that disappears between the final guard and configuration mkdir', async () => {
    const workspacePath = join(root, 'removed-during-save')
    await mkdir(workspacePath)
    await expect(
      createActionPublication(workspacePath, async () => {
        await rm(workspacePath, { recursive: true, force: true })
      }),
    ).rejects.toMatchObject({ reason: { _tag: 'NotFound' } })
    await expect(lstat(workspacePath)).rejects.toMatchObject({ code: 'ENOENT' })
  })
})
