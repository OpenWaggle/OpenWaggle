import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { chatFoldersRoot } from '../../services/chat-folder-path'
import {
  chatFolderContentsThroughHost,
  chatFolderOf,
  createChatThroughHost,
  createProjectSessionThroughHost,
  deleteThroughHost,
  exists,
  interruptDeletionAfterCommit,
  moveChatToProject,
  ownedChatFolderCountThroughHost,
  pointChatFolderRecordAt,
  recoverPendingDeletions,
  sessionDetail,
  shareWorkspace,
  installChatFolderHost,
  workspaceRecord,
} from './chat-folder-host.test-support'

/**
 * A Chat owns the folder it was created in (ADR 0076). Deleting it moves that folder to the
 * operating system's Trash, never deletes it for good, and still deletes the Chat when the Trash
 * refuses.
 */

const { state, trash } = vi.hoisted(() => {
  const calls: string[] = []
  return { state: { userDataDir: '' }, trash: { directory: '', refuse: false, calls } }
})

vi.mock('electron', () => ({
  app: { getPath: () => state.userDataDir },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (value: string) => Buffer.from(value, 'utf8'),
    decryptString: (value: Buffer) => value.toString('utf8'),
  },
  shell: {
    /** The operating system's Trash: the item moves into a folder of its own. */
    trashItem: async (target: string) => {
      trash.calls.push(target)
      if (trash.refuse) throw new Error('The Trash refused the item.')
      const { rename } = await import('node:fs/promises')
      const { basename, join } = await import('node:path')
      await rename(target, join(trash.directory, basename(target)))
    },
  },
}))

const host = installChatFolderHost(state)
/** Where a test puts a link to a folder outside the Chat folders. */
const linkAmongChatFolders = path.join(chatFoldersRoot(), 'linked')

beforeEach(async () => {
  trash.directory = path.join(host.root, 'Trash')
  trash.refuse = false
  trash.calls = []
  await fs.mkdir(trash.directory, { recursive: true })
})

afterEach(async () => {
  trash.calls = []
  await fs.rm(linkAmongChatFolders, { force: true })
})

async function chatWithFiles(names: readonly string[]) {
  const chat = await createChatThroughHost('Split the rent between three of us')
  const folder = chatFolderOf(chat)
  for (const name of names) await fs.writeFile(path.join(folder, name), name)
  return { id: chat.id, folder }
}

describe('Deleting a Chat', () => {
  it('moves its Chat folder, with the files in it, to the Trash and forgets its Workspace', async () => {
    const chat = await chatWithFiles(['flat-costs.csv', 'rent-split.xlsx'])
    const workspace = await workspaceRecord({ sessionId: chat.id })

    const result = await deleteThroughHost(chat.id)

    expect(result).toEqual({ keptChatFolders: [] })
    expect(await sessionDetail(chat.id)).toBeNull()
    expect(await exists(chat.folder)).toBe(false)
    const trashed = path.join(trash.directory, path.basename(chat.folder))
    expect((await fs.readdir(trashed)).toSorted()).toEqual(['flat-costs.csv', 'rent-split.xlsx'])
    expect(workspace?.workingPath).toBe(chat.folder)
    expect(await workspaceRecord({ workspaceId: workspace?.id ?? '' })).toBeNull()
  })

  it('succeeds when the Chat folder is already gone', async () => {
    const chat = await chatWithFiles([])
    await fs.rm(chat.folder, { recursive: true })

    const result = await deleteThroughHost(chat.id)

    expect(result).toEqual({ keptChatFolders: [] })
    expect(await sessionDetail(chat.id)).toBeNull()
    expect(trash.calls).toEqual([])
  })

  it('still deletes the Chat when the Trash refuses its folder, and says where the folder is', async () => {
    const chat = await chatWithFiles(['notes.md'])
    trash.refuse = true

    const result = await deleteThroughHost(chat.id)

    expect(result).toEqual({ keptChatFolders: [{ sessionId: chat.id, path: chat.folder }] })
    expect(await sessionDetail(chat.id)).toBeNull()
    expect(await fs.readdir(chat.folder)).toEqual(['notes.md'])
  })

  it('moves the folder to the Trash when the Host starts again after stopping mid-deletion', async () => {
    const chat = await chatWithFiles(['notes.md'])
    await interruptDeletionAfterCommit(chat.id)
    expect(await exists(chat.folder)).toBe(true)

    await recoverPendingDeletions()

    expect(await exists(chat.folder)).toBe(false)
    expect(trash.calls).toEqual([chat.folder])
  })
})

describe('Which Chat folder a deletion moves to the Trash', () => {
  it('is the folder the Session owns, after it moved to a project', async () => {
    const chat = await chatWithFiles(['plan.md'])
    const project = path.join(host.root, 'project')
    await fs.mkdir(project)
    await promisify(execFile)('git', ['init', project])
    await moveChatToProject(chat.id, project)

    const result = await deleteThroughHost(chat.id)

    expect(result).toEqual({ keptChatFolders: [] })
    expect(await exists(chat.folder)).toBe(false)
    expect(trash.calls).toEqual([chat.folder])
    expect(await exists(project)).toBe(true)
  })

  it('is never a folder the Session works in without owning it', async () => {
    const queen = await chatWithFiles(['shared.csv'])
    const worker = await chatWithFiles([])
    await shareWorkspace(worker.id, queen.id)

    await deleteThroughHost(worker.id)

    expect(await exists(queen.folder)).toBe(true)
    expect(trash.calls).toEqual([worker.folder])
  })

  // Review of PR #580: the stored path went to the Trash unchecked.
  it.each([
    ['a folder outside the Chat folders', (outside: string) => outside],
    ['the folder every Chat folder is made in', () => chatFoldersRoot()],
    ['a link among the Chat folders to a folder outside them', () => linkAmongChatFolders],
  ])('is never %s, which a damaged record names', async (_name, recorded) => {
    const chat = await chatWithFiles([])
    const outside = path.join(host.root, 'Documents')
    await fs.mkdir(outside)
    await fs.writeFile(path.join(outside, 'taxes.pdf'), 'pdf')
    await fs.symlink(outside, linkAmongChatFolders)
    await pointChatFolderRecordAt(chat.id, recorded(outside))

    const result = await deleteThroughHost(chat.id)

    expect(result).toEqual({ keptChatFolders: [{ sessionId: chat.id, path: recorded(outside) }] })
    expect(await sessionDetail(chat.id)).toBeNull()
    expect(trash.calls).toEqual([])
    expect(await fs.readdir(outside)).toEqual(['taxes.pdf'])
  })

  it('stays where it is while another Session still works in it', async () => {
    const queen = await chatWithFiles(['shared.csv'])
    const worker = await chatWithFiles([])
    await shareWorkspace(worker.id, queen.id)

    const result = await deleteThroughHost(queen.id)

    expect(result).toEqual({ keptChatFolders: [{ sessionId: queen.id, path: queen.folder }] })
    expect(await exists(queen.folder)).toBe(true)
    expect(trash.calls).toEqual([])
  })
})

describe('What the delete dialog is told about a Chat folder', () => {
  it('counts the files the folder the Session owns holds, in every folder down', async () => {
    const chat = await chatWithFiles(['flat-costs.csv', 'rent-split.xlsx'])
    await fs.mkdir(path.join(chat.folder, 'receipts', 'march'), { recursive: true })
    await fs.writeFile(path.join(chat.folder, 'receipts', 'march', 'power.pdf'), 'pdf')

    expect(await chatFolderContentsThroughHost(chat.id)).toEqual({
      path: chat.folder,
      fileCount: 3,
      fileCountCapped: false,
    })
  })

  it('says the folder is gone when it is', async () => {
    const chat = await chatWithFiles([])
    await fs.rm(chat.folder, { recursive: true })

    expect(await chatFolderContentsThroughHost(chat.id)).toEqual({
      path: chat.folder,
      fileCount: null,
      fileCountCapped: false,
    })
  })

  it('fails as a count of the Chat folder, not as a defect, when the folder cannot be read', async () => {
    const chat = await chatWithFiles(['notes.md'])
    await fs.chmod(chat.folder, 0o000)
    try {
      await expect(chatFolderContentsThroughHost(chat.id)).rejects.toThrow(
        'Failed to count the files in the Chat folder.',
      )
    } finally {
      await fs.chmod(chat.folder, 0o700)
    }
  })

  it('names the folder the Session owns, not the one it works in', async () => {
    const queen = await chatWithFiles(['shared.csv'])
    const worker = await chatWithFiles([])
    await shareWorkspace(worker.id, queen.id)
    const moved = await chatWithFiles(['plan.md'])
    const project = path.join(host.root, 'project')
    await fs.mkdir(project)
    await moveChatToProject(moved.id, project)

    expect(await chatFolderContentsThroughHost(worker.id)).toMatchObject({ path: worker.folder })
    expect(await chatFolderContentsThroughHost(moved.id)).toMatchObject({
      path: moved.folder,
      fileCount: 1,
    })
  })
})

describe('How many Chat folders deleting several Sessions moves to the Trash', () => {
  it('counts the Sessions that own one, a Chat or a Session moved out of Chats', async () => {
    const chat = await chatWithFiles(['notes.md'])
    const moved = await chatWithFiles(['plan.md'])
    const project = path.join(host.root, 'project')
    await fs.mkdir(project)
    await promisify(execFile)('git', ['init', project])
    await moveChatToProject(moved.id, project)
    const projectSession = await createProjectSessionThroughHost(project)

    expect(
      await ownedChatFolderCountThroughHost([chat.id, moved.id, projectSession.id, chat.id]),
    ).toBe(2)
    expect(await ownedChatFolderCountThroughHost([projectSession.id])).toBe(0)
    expect(await ownedChatFolderCountThroughHost([])).toBe(0)
  })
})
