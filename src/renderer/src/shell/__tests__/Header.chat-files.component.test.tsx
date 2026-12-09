import { SessionId } from '@shared/types/brand'
import type { ChatFolderFiles } from '@shared/types/chat-folder'
import type { SessionDetail } from '@shared/types/session'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { Header } from '../Header'
import { resetWorkspaceShellStores } from './workspace-shell.test-harness'
import { renderAtRoute } from './workspace-shell-render.test-harness'

/*
 * The header's Files button in a Chat (ADR 0076). Only the preload is replaced: the stores, the
 * query client and a memory router are the real ones.
 */
const FOLDER = '/home/me/.openwaggle/chats/2026-12-04-split-the-rent-chat0001'

const mocks = vi.hoisted(() => ({
  getChatFolderFiles: vi.fn(),
  watchWorkspaceFiles: vi.fn(async (root: string) => root),
  onWorkspaceFilesChanged: vi.fn<
    (listener: (event: { workingPath: string }) => void) => () => void
  >(() => () => undefined),
  unwatchWorkspaceFiles: vi.fn(async () => undefined),
  openPath: vi.fn(async () => undefined),
  copyToClipboard: vi.fn(),
  getGitStatus: vi.fn(async () => null),
}))
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(mocks),
}))

const CHAT: SessionDetail = {
  id: SessionId('chat-1'),
  title: 'Split the rent',
  messages: [],
  projectPath: null,
  chatFolderPath: FOLDER,
  createdAt: 1,
  updatedAt: 2,
}

/** The same Session in a project: one that moved there from Chats, or one that never was a Chat. */
function inProject(projectPath: string) {
  const { chatFolderPath: _chatFolder, ...session } = CHAT
  return { ...session, projectPath } satisfies SessionDetail
}

function folderFiles(files: Partial<ChatFolderFiles>) {
  return {
    path: FOLDER,
    workingHere: true,
    addedByYou: [],
    madeHere: [],
    fileCount: 0,
    fileCountCapped: false,
    ...files,
  } satisfies ChatFolderFiles
}

function openSession(session: SessionDetail) {
  useChatStore.setState({ activeSessionId: session.id, activeSession: session })
}

describe('The header Files button in a Chat', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetWorkspaceShellStores(null)
  })
  afterEach(() => resetWorkspaceShellStores(null))

  it('counts the files in the Chat folder and lists them by who added them', async () => {
    mocks.getChatFolderFiles.mockResolvedValue(
      folderFiles({
        addedByYou: ['flat-costs.csv'],
        madeHere: ['rent-split.xlsx', 'receipts/march.pdf'],
        fileCount: 3,
      }),
    )
    openSession(CHAT)
    await renderAtRoute(<Header />)

    fireEvent.click(await screen.findByRole('button', { name: 'Files 3' }))

    const popover = screen.getByRole('dialog', { name: 'Files in this chat' })
    const added = within(popover).getByRole('group', { name: 'You added' })
    const made = within(popover).getByRole('group', { name: 'Made here' })
    expect(
      within(added)
        .getAllByRole('button')
        .map((row) => row.textContent),
    ).toEqual(['flat-costs.csv'])
    expect(
      within(made)
        .getAllByRole('button')
        .map((row) => row.textContent),
    ).toEqual(['rent-split.xlsx', 'receipts/march.pdf'])
    expect(mocks.getChatFolderFiles).toHaveBeenCalledWith(CHAT.id)
  })

  it('opens a file the way the Files panel does', async () => {
    mocks.getChatFolderFiles.mockResolvedValue(
      folderFiles({ madeHere: ['receipts/march.pdf'], fileCount: 1 }),
    )
    openSession(CHAT)
    const view = await renderAtRoute(<Header />, '/sessions/chat-1')

    fireEvent.click(await screen.findByRole('button', { name: 'Files 1' }))
    fireEvent.click(screen.getByRole('button', { name: 'receipts/march.pdf' }))

    await waitFor(() =>
      expect(view.location()).toMatchObject({
        pathname: '/sessions/chat-1',
        search: { panel: 'file', filePath: 'receipts/march.pdf' },
      }),
    )
    expect(screen.queryByRole('dialog', { name: 'Files in this chat' })).toBeNull()
  })

  it('opens a popover that is no part of the header drag region, so clicks reach its rows', async () => {
    mocks.getChatFolderFiles.mockResolvedValue(folderFiles({ madeHere: ['a.md'], fileCount: 1 }))
    openSession(CHAT)
    await renderAtRoute(<Header />)

    fireEvent.click(await screen.findByRole('button', { name: 'Files 1' }))

    // The popover sits inside the header, a window drag region whose app region Chromium passes
    // down, so without its own `no-drag` macOS took each click on it as a window drag.
    expect(screen.getByRole('banner')).toHaveClass('drag-region')
    expect(screen.getByRole('dialog', { name: 'Files in this chat' })).toHaveClass('no-drag')
  })

  it('opens the folder and copies its path', async () => {
    mocks.getChatFolderFiles.mockResolvedValue(folderFiles({ madeHere: ['a.md'], fileCount: 1 }))
    openSession(CHAT)
    await renderAtRoute(<Header />)
    const button = await screen.findByRole('button', { name: 'Files 1' })

    fireEvent.click(button)
    fireEvent.click(screen.getByRole('button', { name: 'Open folder' }))
    fireEvent.click(button)
    fireEvent.click(screen.getByRole('button', { name: 'Copy path' }))

    expect(mocks.openPath).toHaveBeenCalledWith(FOLDER)
    expect(mocks.copyToClipboard).toHaveBeenCalledWith(FOLDER)
  })

  it.each([
    ['an empty folder', folderFiles({}), 'Files', 'No files yet'],
    [
      'a folder with more files than it lists',
      folderFiles({ madeHere: ['a.md', 'b.md'], fileCount: 5 }),
      'Files 5',
      '3 more files',
    ],
    [
      'a folder too large to count',
      folderFiles({
        addedByYou: ['a.zip'],
        madeHere: ['b.md'],
        fileCount: 1000,
        fileCountCapped: true,
      }),
      'Files 1,000+',
      'More than 998 more files',
    ],
    [
      'a folder whose listing stopped at the folders it may read, every file found listed',
      folderFiles({ madeHere: ['brief.md'], fileCount: 1, fileCountCapped: true }),
      'Files 1+',
      'Some files may not be listed',
    ],
    [
      'a folder whose listing stopped before it found a file',
      folderFiles({ fileCount: 0, fileCountCapped: true }),
      'Files',
      'Some files may not be listed',
    ],
  ])('says what %s holds in one line', async (_case, files, buttonName, line) => {
    mocks.getChatFolderFiles.mockResolvedValue(files)
    openSession(CHAT)
    await renderAtRoute(<Header />)

    fireEvent.click(await screen.findByRole('button', { name: buttonName }))

    expect(
      within(screen.getByRole('dialog', { name: 'Files in this chat' })).getByText(line),
    ).toBeInTheDocument()
  })

  it('shows a file the agent writes without reopening the Chat', async () => {
    let notifyChange: (event: { workingPath: string }) => void = () => undefined
    mocks.onWorkspaceFilesChanged.mockImplementation((listener) => {
      notifyChange = listener
      return () => undefined
    })
    mocks.getChatFolderFiles.mockResolvedValue(folderFiles({ madeHere: ['a.md'], fileCount: 1 }))
    openSession(CHAT)
    await renderAtRoute(<Header />)
    await screen.findByRole('button', { name: 'Files 1' })
    await waitFor(() => expect(mocks.watchWorkspaceFiles).toHaveBeenCalledWith(FOLDER))

    mocks.getChatFolderFiles.mockResolvedValue(
      folderFiles({ madeHere: ['a.md', 'rent-split.xlsx'], fileCount: 2 }),
    )
    act(() => notifyChange({ workingPath: FOLDER }))

    expect(await screen.findByRole('button', { name: 'Files 2' })).toBeInTheDocument()
  })

  // A new Chat's first message copies its attachments while the button is reading the folder and
  // starting the watch; a copy that lands before the watch is ready sends no change.
  it('reads the folder again once the watch is ready, so no change before it is lost', async () => {
    let watchReady: (root: string) => void = () => undefined
    mocks.watchWorkspaceFiles.mockImplementationOnce(
      (root: string) =>
        new Promise<string>((resolve) => {
          watchReady = () => resolve(root)
        }),
    )
    mocks.getChatFolderFiles.mockResolvedValue(folderFiles({}))
    openSession(CHAT)
    await renderAtRoute(<Header />)
    await screen.findByRole('button', { name: 'Files' })

    mocks.getChatFolderFiles.mockResolvedValue(
      folderFiles({ addedByYou: ['lease.pdf', 'rent-budget.txt'], fileCount: 2 }),
    )
    await act(async () => watchReady(FOLDER))

    expect(await screen.findByRole('button', { name: 'Files 2' })).toBeInTheDocument()
  })

  it('names the files of a Chat that moved to a project as the files from the chat', async () => {
    mocks.getChatFolderFiles.mockResolvedValue(
      folderFiles({ workingHere: false, madeHere: ['trace.txt'], fileCount: 1 }),
    )
    openSession(inProject('/repo/gosafe'))
    const view = await renderAtRoute(<Header />, '/sessions/chat-1')

    fireEvent.click(await screen.findByRole('button', { name: 'Files 1' }))
    expect(screen.getByRole('dialog', { name: 'Files from the chat' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'trace.txt' }))

    // The Files panel shows the project now, so the file names the folder it is in.
    await waitFor(() =>
      expect(view.location().search).toMatchObject({
        panel: 'file',
        filePath: 'trace.txt',
        fileRoot: FOLDER,
      }),
    )
  })

  it('is not offered to a Session in a project that never was a Chat', async () => {
    mocks.getChatFolderFiles.mockResolvedValue(null)
    openSession(inProject('/repo/openwaggle'))
    await renderAtRoute(<Header />)

    await waitFor(() => expect(mocks.getChatFolderFiles).toHaveBeenCalledWith(CHAT.id))
    expect(screen.queryByRole('button', { name: /^Files/ })).toBeNull()
  })
})
