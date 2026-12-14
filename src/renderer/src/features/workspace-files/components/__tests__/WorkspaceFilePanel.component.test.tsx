import type {
  WorkspaceBinaryFileReadResult,
  WorkspaceTextFileReadResult,
} from '@shared/types/workspace-files'
import { fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useUIStore } from '@/shell/ui-store'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'

const mocks = vi.hoisted(() => ({
  listWorkspaceExternalEditors: vi.fn(),
  onWorkspaceFilesChanged: vi.fn(() => vi.fn()),
  openWorkspaceFileExternal: vi.fn(),
  searchWorkspaceFiles: vi.fn(),
  readWorkspaceFile: vi.fn(),
  unwatchWorkspaceFiles: vi.fn().mockResolvedValue(undefined),
  watchWorkspaceFiles: vi.fn().mockResolvedValue(undefined),
  writeWorkspaceFile: vi.fn(),
  createObjectURL: vi.fn(() => 'blob:workspace-preview'),
  revokeObjectURL: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', () => ({
  api: mocks,
}))

import { WorkspaceFilePanel } from '../WorkspaceFilePanel'

const FILE: WorkspaceTextFileReadResult = {
  path: 'src/example.ts',
  basename: 'example.ts',
  size: 17,
  modifiedAt: 1,
  revision: 'revision-1',
  mimeType: 'text/typescript',
  previewKind: 'text',
  content: 'export const x = 1',
  language: 'typescript',
  documentVersion: 0,
  fidelity: {
    encoding: 'utf-8',
    lineEnding: 'none',
    finalNewline: false,
    indentStyle: 'space',
    indentSize: 2,
    editorConfigApplied: false,
  },
}

const IMAGE_FILE: WorkspaceBinaryFileReadResult = {
  path: 'assets/example.png',
  basename: 'example.png',
  size: 3,
  modifiedAt: 1,
  revision: 'image-revision-1',
  mimeType: 'image/png',
  previewKind: 'image',
  data: Uint8Array.from([1, 2, 3]),
}

describe('WorkspaceFilePanel external open', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    window.localStorage.clear()
    Object.defineProperties(URL, {
      createObjectURL: { configurable: true, value: mocks.createObjectURL },
      revokeObjectURL: { configurable: true, value: mocks.revokeObjectURL },
    })
    useUIStore.getState().clearToast()
    mocks.readWorkspaceFile.mockResolvedValue(FILE)
    mocks.listWorkspaceExternalEditors.mockResolvedValue([
      { id: 'vscode', label: 'Visual Studio Code' },
      { id: 'zed', label: 'Zed' },
    ])
    mocks.searchWorkspaceFiles.mockResolvedValue([
      { path: 'src/example.ts', basename: 'example.ts' },
      { path: 'src/other.ts', basename: 'other.ts' },
    ])
    useUIStore.setState({ workspaceTreeOpen: true })
  })

  afterEach(() => {
    useUIStore.getState().clearToast()
  })

  it('surfaces an external-editor rejection as an error toast', async () => {
    mocks.openWorkspaceFileExternal.mockRejectedValue(new Error('No editor is registered'))
    renderWithQueryClient(
      <WorkspaceFilePanel
        projectPath="/project"
        relativePath="src/example.ts"
        line={null}
        onClose={vi.fn()}
        onOpenFile={vi.fn()}
      />,
    )
    const openButton = await screen.findByRole('button', { name: 'Open file in external editor' })

    fireEvent.click(openButton)
    fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Visual Studio Code' }))

    await vi.waitFor(() =>
      expect(useUIStore.getState().toastData).toEqual({
        message: 'No editor is registered',
        variant: 'error',
      }),
    )
  })

  // QA round 21: a Session opened with a file in its address, after its worktree was removed.
  it("says the Session's folder is gone when the Host answers so for the open file", async () => {
    const message = "This Session's worktree folder no longer exists."
    mocks.readWorkspaceFile.mockResolvedValue({ type: 'folder-missing', message })
    renderWithQueryClient(
      <WorkspaceFilePanel
        projectPath="/worktree-a"
        relativePath="src/example.ts"
        line={null}
        onClose={vi.fn()}
        onOpenFile={vi.fn()}
      />,
    )

    expect(await screen.findByText(message)).toBeInTheDocument()
  })

  // Review C, round 8: narrowing on `message` took any read carrying one for a gone folder.
  it('shows a file read that also carries a message as the file', async () => {
    const withMessage = { ...FILE, message: 'A field this window does not know yet.' }
    mocks.readWorkspaceFile.mockResolvedValue(withMessage)
    renderWithQueryClient(
      <WorkspaceFilePanel
        projectPath="/project"
        relativePath="src/example.ts"
        line={null}
        onClose={vi.fn()}
        onOpenFile={vi.fn()}
      />,
    )

    await vi.waitFor(() => expect(screen.queryByText('Loading file…')).toBeNull())
    expect(screen.queryByText(withMessage.message)).toBeNull()
  })

  it('opens the selected editor and remembers it for the primary action', async () => {
    mocks.openWorkspaceFileExternal.mockResolvedValue(undefined)
    renderWithQueryClient(
      <WorkspaceFilePanel
        projectPath="/project"
        relativePath="src/example.ts"
        line={12}
        onClose={vi.fn()}
        onOpenFile={vi.fn()}
      />,
    )

    fireEvent.click(await screen.findByRole('button', { name: 'Choose external editor' }))
    fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Zed' }))

    await vi.waitFor(() =>
      expect(mocks.openWorkspaceFileExternal).toHaveBeenCalledWith({
        projectPath: '/project',
        path: 'src/example.ts',
        editor: 'zed',
        line: 12,
      }),
    )
    expect(window.localStorage.getItem('openwaggle:preferred-external-editor')).toBe('zed')

    const primaryButton = await screen.findByRole('button', {
      name: 'Open file in external editor',
    })
    await vi.waitFor(() => expect(primaryButton).toHaveAttribute('title', 'Open in Zed'))
    fireEvent.click(primaryButton)
    await vi.waitFor(() => expect(mocks.openWorkspaceFileExternal).toHaveBeenCalledTimes(2))
    expect(mocks.openWorkspaceFileExternal).toHaveBeenLastCalledWith({
      projectPath: '/project',
      path: 'src/example.ts',
      editor: 'zed',
      line: 12,
    })
  })

  it('releases a binary preview URL when the preview unmounts', async () => {
    mocks.readWorkspaceFile.mockResolvedValue(IMAGE_FILE)
    const view = renderWithQueryClient(
      <WorkspaceFilePanel
        projectPath="/project"
        relativePath="assets/example.png"
        line={null}
        onClose={vi.fn()}
        onOpenFile={vi.fn()}
      />,
    )

    expect(await screen.findByRole('img', { name: 'example.png' })).toBeInTheDocument()
    expect(mocks.createObjectURL).toHaveBeenCalledTimes(1)

    view.unmount()

    expect(mocks.revokeObjectURL).toHaveBeenCalledWith('blob:workspace-preview')
  })

  it('places the shared workspace navigator after the file content and collapses it', async () => {
    renderWithQueryClient(
      <WorkspaceFilePanel
        projectPath="/project"
        relativePath="src/example.ts"
        line={null}
        onClose={vi.fn()}
        onOpenFile={vi.fn()}
      />,
    )

    const navigator = await screen.findByRole('complementary', { name: 'Workspace navigator' })
    const body = navigator.parentElement
    expect(body?.firstElementChild).not.toBe(navigator)
    expect(body?.lastElementChild).toBe(navigator)

    fireEvent.click(screen.getByRole('button', { name: 'Toggle workspace navigator' }))
    expect(screen.queryByRole('complementary', { name: 'Workspace navigator' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Toggle workspace navigator' }))
    expect(
      await screen.findByRole('complementary', { name: 'Workspace navigator' }),
    ).toBeInTheDocument()
  })
})
