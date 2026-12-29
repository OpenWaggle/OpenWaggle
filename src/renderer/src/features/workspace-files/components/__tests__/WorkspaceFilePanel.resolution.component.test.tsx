import type {
  WorkspaceFilesChangedEvent,
  WorkspaceTextFileReadResult,
} from '@shared/types/workspace-files'
import { fireEvent, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useUIStore } from '@/shell/ui-store'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'

const mocks = vi.hoisted(() => ({
  listWorkspaceExternalEditors: vi.fn(),
  onWorkspaceFilesChanged: vi.fn<
    (callback: (event: WorkspaceFilesChangedEvent) => void) => () => void
  >(() => vi.fn()),
  openWorkspaceFileExternal: vi.fn(),
  searchWorkspaceFiles: vi.fn(),
  readWorkspaceFile: vi.fn(),
  unwatchWorkspaceFiles: vi.fn().mockResolvedValue(undefined),
  watchWorkspaceFiles: vi.fn().mockResolvedValue('/project'),
  writeWorkspaceFile: vi.fn(),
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

describe('WorkspaceFilePanel missing-path resolution and targeted watch invalidation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    window.localStorage.clear()
    mocks.readWorkspaceFile.mockResolvedValue(FILE)
    mocks.searchWorkspaceFiles.mockResolvedValue([
      { path: 'src/example.ts', basename: 'example.ts' },
    ])
    useUIStore.setState({ workspaceTreeOpen: true })
  })

  it('auto-resolves a bare filename mention on ENOENT when a unique workspace match exists', async () => {
    const onOpenFile = vi.fn()
    mocks.readWorkspaceFile.mockImplementation(async (_project: string, filePath: string) => {
      if (filePath === 'change-request-snapshot-follower.ts') {
        throw new Error(
          "ENOENT: no such file or directory, lstat '/project/change-request-snapshot-follower.ts'",
        )
      }
      return {
        ...FILE,
        path: 'src/main/application/change-request-snapshot-follower.ts',
        basename: 'change-request-snapshot-follower.ts',
      }
    })
    mocks.searchWorkspaceFiles.mockResolvedValue([
      {
        path: 'src/main/application/change-request-snapshot-follower.ts',
        basename: 'change-request-snapshot-follower.ts',
      },
      {
        path: 'src/main/application/__tests__/change-request-snapshot-follower.unit.test.ts',
        basename: 'change-request-snapshot-follower.unit.test.ts',
      },
    ])

    renderWithQueryClient(
      <WorkspaceFilePanel
        projectPath="/project"
        relativePath="change-request-snapshot-follower.ts"
        line={93}
        onClose={vi.fn()}
        onOpenFile={onOpenFile}
      />,
    )

    expect(
      await screen.findByRole('region', {
        name: 'Source for src/main/application/change-request-snapshot-follower.ts',
      }),
    ).toBeInTheDocument()
    // Tree auto-expands parent folders of the resolved path and highlights the file row.
    expect(
      await screen.findByRole('button', { name: 'change-request-snapshot-follower.ts' }),
    ).toBeInTheDocument()
    expect(
      screen.getAllByTitle('src/main/application/change-request-snapshot-follower.ts').length,
    ).toBeGreaterThanOrEqual(1)
    await vi.waitFor(() =>
      expect(mocks.readWorkspaceFile).toHaveBeenCalledWith(
        '/project',
        'src/main/application/change-request-snapshot-follower.ts',
      ),
    )
    expect(screen.queryByText(/ENOENT/u)).toBeNull()
  })

  it('shows the explorer loading state while deferring a cold tree scan behind an active file read', async () => {
    const deferred: { resolve: ((file: WorkspaceTextFileReadResult) => void) | null } = {
      resolve: null,
    }
    mocks.readWorkspaceFile.mockImplementation(
      () =>
        new Promise<WorkspaceTextFileReadResult>((resolve) => {
          deferred.resolve = resolve
        }),
    )

    renderWithQueryClient(
      <WorkspaceFilePanel
        projectPath="/project"
        relativePath="src/example.ts"
        line={null}
        onClose={vi.fn()}
        onOpenFile={vi.fn()}
      />,
    )

    expect(screen.getByText('Loading files…')).toBeInTheDocument()
    expect(mocks.searchWorkspaceFiles).not.toHaveBeenCalled()

    deferred.resolve?.(FILE)
    expect(await screen.findByRole('button', { name: 'example.ts' })).toBeInTheDocument()
    expect(mocks.searchWorkspaceFiles).toHaveBeenCalledTimes(1)
  })

  it('shows clickable candidates on ENOENT when multiple workspace files match an ambiguous name', async () => {
    const onOpenFile = vi.fn()
    mocks.readWorkspaceFile.mockRejectedValue(
      new Error("ENOENT: no such file or directory, lstat '/project/SKILL.md'"),
    )
    mocks.searchWorkspaceFiles.mockResolvedValue([
      { path: '.agents/skills/pr/SKILL.md', basename: 'SKILL.md' },
      { path: '.agents/skills/ready/SKILL.md', basename: 'SKILL.md' },
    ])

    renderWithQueryClient(
      <WorkspaceFilePanel
        projectPath="/project"
        relativePath="SKILL.md"
        line={14}
        onClose={vi.fn()}
        onOpenFile={onOpenFile}
      />,
    )

    expect(await screen.findByText(/Multiple files match/u)).toBeInTheDocument()
    fireEvent.click(await screen.findByRole('button', { name: '.agents/skills/ready/SKILL.md' }))
    expect(onOpenFile).toHaveBeenCalledWith('.agents/skills/ready/SKILL.md', 14, { replace: true })
  })

  it('keeps the ENOENT message when no workspace file matches a missing path', async () => {
    const message = "ENOENT: no such file or directory, lstat '/project/missing.ts'"
    mocks.readWorkspaceFile.mockRejectedValue(new Error(message))
    mocks.searchWorkspaceFiles.mockResolvedValue([])

    renderWithQueryClient(
      <WorkspaceFilePanel
        projectPath="/project"
        relativePath="missing.ts"
        line={null}
        onClose={vi.fn()}
        onOpenFile={vi.fn()}
      />,
    )

    expect(await screen.findByText(message)).toBeInTheDocument()
  })

  it('does not refetch the open file when the watcher reports an unrelated changed path', async () => {
    const emit: { listener: ((event: WorkspaceFilesChangedEvent) => void) | null } = {
      listener: null,
    }
    mocks.onWorkspaceFilesChanged.mockImplementation((callback) => {
      emit.listener = callback
      return vi.fn()
    })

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
    expect(mocks.readWorkspaceFile).toHaveBeenCalledTimes(1)

    emit.listener?.({ workingPath: '/project', paths: ['src/unrelated.ts'], overflow: false })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(mocks.readWorkspaceFile).toHaveBeenCalledTimes(1)

    emit.listener?.({ workingPath: '/project', paths: ['src/example.ts'], overflow: false })
    await vi.waitFor(() => expect(mocks.readWorkspaceFile).toHaveBeenCalledTimes(2))

    // Directory-level events (e.g. a directory rename) also invalidate child files under that dir.
    emit.listener?.({ workingPath: '/project', paths: ['src'], overflow: false })
    await vi.waitFor(() => expect(mocks.readWorkspaceFile).toHaveBeenCalledTimes(3))
  })
})
