import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, it, vi } from 'vitest'
import {
  CHAT_FOLDER_FILES_COUNT_LIMIT,
  CHAT_FOLDER_FILES_LIST_LIMIT,
} from '../chat-folder-file-listing'
import {
  attachThroughHost,
  chatFolderFilesThroughHost,
  chatFolderOf,
  createChatThroughHost,
  createProjectSessionThroughHost,
  installChatFolderHost,
  moveChatToProject,
  shareWorkspace,
} from './chat-folder-host.test-support'

/**
 * The header's Files button in a Chat lists the files in its Chat folder: the copies of files the
 * user attached apart from everything else (ADR 0076).
 */

const { state } = vi.hoisted(() => ({ state: { userDataDir: '' } }))

vi.mock('electron', () => ({
  app: { getPath: () => state.userDataDir },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (value: string) => Buffer.from(value, 'utf8'),
    decryptString: (value: Buffer) => value.toString('utf8'),
  },
}))

const host = installChatFolderHost(state)

/** A file on the user's computer, outside any Chat folder, to attach. */
async function fileOnComputer(name: string, content: string) {
  const directory = path.join(host.root, 'Downloads')
  await fs.mkdir(directory, { recursive: true })
  const filePath = path.join(directory, name)
  await fs.writeFile(filePath, content)
  return filePath
}

describe('The files the header lists for a Chat', () => {
  it('lists the copies of files the user attached apart from the files made in the folder', async () => {
    const chat = await createChatThroughHost('Split the rent between three of us')
    const folder = chatFolderOf(chat)
    await attachThroughHost(chat.id, await fileOnComputer('flat-costs.csv', 'rent,1650'))
    await fs.writeFile(path.join(folder, 'rent-split.xlsx'), 'xlsx')

    expect(await chatFolderFilesThroughHost(chat.id)).toEqual({
      path: folder,
      workingHere: true,
      addedByYou: ['flat-costs.csv'],
      madeHere: ['rent-split.xlsx'],
      fileCount: 2,
      fileCountCapped: false,
    })
  })

  it('names files in folders inside it by their path, shallowest first, and leaves hidden ones out', async () => {
    const chat = await createChatThroughHost('Sort my receipts')
    const folder = chatFolderOf(chat)
    await fs.mkdir(path.join(folder, 'receipts', 'march'), { recursive: true })
    await fs.mkdir(path.join(folder, '.venv'))
    await fs.writeFile(path.join(folder, 'receipts', 'march', 'power.pdf'), 'pdf')
    await fs.writeFile(path.join(folder, 'receipts', 'rent.pdf'), 'pdf')
    await fs.writeFile(path.join(folder, 'summary.md'), '# Receipts')
    await fs.writeFile(path.join(folder, '.DS_Store'), '')
    await fs.writeFile(path.join(folder, '.venv', 'pyvenv.cfg'), '')

    expect(await chatFolderFilesThroughHost(chat.id)).toMatchObject({
      addedByYou: [],
      madeHere: ['summary.md', 'receipts/rent.pdf', 'receipts/march/power.pdf'],
      fileCount: 3,
    })
  })

  it('stops listing a copy the user attached once it is gone from the folder', async () => {
    const chat = await createChatThroughHost('Read this lease clause')
    const folder = chatFolderOf(chat)
    await attachThroughHost(chat.id, await fileOnComputer('lease-page-4.jpg', 'jpeg'))
    await fs.rm(path.join(folder, 'lease-page-4.jpg'))

    expect(await chatFolderFilesThroughHost(chat.id)).toMatchObject({
      addedByYou: [],
      madeHere: [],
      fileCount: 0,
    })
  })

  it('lists as many files as the popover shows and counts a very large folder up to a limit', async () => {
    const chat = await createChatThroughHost('Unpack this archive')
    const folder = chatFolderOf(chat)
    await attachThroughHost(chat.id, await fileOnComputer('archive.zip', 'zip'))
    await fs.mkdir(path.join(folder, 'unpacked'))
    await Promise.all(
      Array.from({ length: CHAT_FOLDER_FILES_COUNT_LIMIT + 5 }, (_unused, index) =>
        fs.writeFile(path.join(folder, 'unpacked', `part-${String(index).padStart(4, '0')}`), ''),
      ),
    )

    const files = await chatFolderFilesThroughHost(chat.id)

    expect(files?.addedByYou).toEqual(['archive.zip'])
    expect(files?.madeHere).toHaveLength(CHAT_FOLDER_FILES_LIST_LIMIT - 1)
    expect(files?.madeHere[0]).toBe('unpacked/part-0000')
    expect(files).toMatchObject({
      fileCount: CHAT_FOLDER_FILES_COUNT_LIMIT,
      fileCountCapped: true,
    })
  })
})

describe('Whose Chat folder the header lists', () => {
  it('is the one a Chat moved to a project still owns, saying it no longer works there', async () => {
    const chat = await createChatThroughHost('Why is the login slow')
    const folder = chatFolderOf(chat)
    await fs.writeFile(path.join(folder, 'trace.txt'), 'trace')
    const project = path.join(host.root, 'gosafe')
    await fs.mkdir(project)
    await moveChatToProject(chat.id, project)

    expect(await chatFolderFilesThroughHost(chat.id)).toMatchObject({
      path: folder,
      workingHere: false,
      madeHere: ['trace.txt'],
    })
  })

  it("is the Queen's for a Worker that shares it, though the Worker owns no folder", async () => {
    const queen = await createChatThroughHost('Plan the trip')
    const worker = await createChatThroughHost('Price the trains')
    await shareWorkspace(worker.id, queen.id)
    await fs.writeFile(path.join(chatFolderOf(queen), 'trains.csv'), 'route,price')

    expect(await chatFolderFilesThroughHost(worker.id)).toMatchObject({
      path: chatFolderOf(queen),
      workingHere: true,
      madeHere: ['trains.csv'],
    })
  })

  it('is none for a Session in a project that never was a Chat', async () => {
    const project = path.join(host.root, 'openwaggle')
    await fs.mkdir(project)
    await promisify(execFile)('git', ['init', project])
    const session = await createProjectSessionThroughHost(project)

    expect(await chatFolderFilesThroughHost(session.id)).toBeNull()
  })
})
