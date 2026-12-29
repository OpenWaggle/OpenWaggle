import type { WorkspaceFileEntry } from '@shared/types/workspace-files'
import { api } from '@/shared/lib/ipc'
import { ipcErrorMessage } from '@/shared/lib/ipc-error-message'
import { WorkspaceTreePanel } from '@/shared/ui/WorkspaceTreePanel'
import { useUIStore } from '@/shell/ui-store'
import { useResolvedWorkspaceFilePath } from '../hooks/useResolvedWorkspaceFilePath'
import { useWorkspaceEntryMutations } from '../hooks/useWorkspaceEntryMutations'
import { useWorkspaceFileNavigation } from '../hooks/useWorkspaceFileNavigation'
import { useWorkspaceFileWatcher } from '../hooks/useWorkspaceFileWatcher'
import { WorkspaceFileBrowser } from './WorkspaceFileBrowser'
import { GoToLineDialog, WorkspaceMutationDialog } from './WorkspaceFileDialogs'
import { WorkspaceFilePanelHeader } from './WorkspaceFilePanelHeader'
import { WorkspaceFilePane, type WorkspaceFileOpenHandler } from './WorkspaceFilePreview'

interface WorkspaceFilePanelProps {
  readonly projectPath: string | null
  readonly relativePath: string
  readonly line: number | null
  readonly onClose: () => void
  readonly onOpenFile: WorkspaceFileOpenHandler
}

function WorkspaceFilePanelBody({
  state,
  actions,
}: {
  readonly state: {
    readonly workspaceTreeOpen: boolean
    readonly projectPath: string | null
    readonly relativePath: string
    readonly requestedPath: string
    readonly resolving: boolean
    readonly ambiguousMatches: readonly WorkspaceFileEntry[] | null
    readonly line: number | null
  }
  readonly actions: {
    readonly onOpenFile: WorkspaceFileOpenHandler
    readonly onMoveEntry: (sourcePath: string, targetPath: string) => void
  }
}) {
  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex min-h-0 min-w-0 flex-1">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <WorkspaceFilePane
            projectPath={state.projectPath}
            relativePath={state.relativePath}
            requestedPath={state.requestedPath}
            resolving={state.resolving}
            ambiguousMatches={state.ambiguousMatches}
            line={state.line}
            onOpenFile={actions.onOpenFile}
          />
        </div>
      </div>
      {state.projectPath ? (
        <WorkspaceTreePanel open={state.workspaceTreeOpen}>
          <WorkspaceFileBrowser
            projectPath={state.projectPath}
            currentPath={state.relativePath}
            onOpenFile={actions.onOpenFile}
            onMoveEntry={actions.onMoveEntry}
          />
        </WorkspaceTreePanel>
      ) : null}
    </div>
  )
}

export function WorkspaceFilePanel(input: WorkspaceFilePanelProps) {
  const resolved = useResolvedWorkspaceFilePath(input.projectPath, input.relativePath)
  const activeRelativePath = resolved.effectivePath
  const navigation = useWorkspaceFileNavigation({
    ...input,
    relativePath: activeRelativePath,
  })
  const mutations = useWorkspaceEntryMutations({
    projectPath: input.projectPath,
    relativePath: activeRelativePath,
    onOpenFile: input.onOpenFile,
    onClose: input.onClose,
  })
  useWorkspaceFileWatcher(input.projectPath, mutations.refreshAllWatchedQueries)
  const showToast = useUIStore((state) => state.showToast)
  const workspaceTreeOpen = useUIStore((state) => state.workspaceTreeOpen)
  const toggleWorkspaceTree = useUIStore((state) => state.toggleWorkspaceTree)

  function moveEntry(sourcePath: string, targetPath: string) {
    void mutations
      .move(sourcePath, targetPath)
      .then((moved) => (moved ? mutations.refresh() : undefined))
      .catch((error: unknown) => showToast(ipcErrorMessage(error), 'error'))
  }

  function openGoToLine() {
    navigation.setGoToLineValue(input.line ? String(input.line) : '')
    navigation.setGoToLineOpen(true)
  }

  return (
    <div className="flex size-full min-h-0 flex-col bg-bg">
      <WorkspaceFilePanelHeader
        state={{
          projectPath: input.projectPath,
          relativePath: activeRelativePath,
          line: input.line,
          workspaceTreeOpen,
        }}
        actions={{
          onToggleWorkspaceTree: toggleWorkspaceTree,
          onExternalEditorError: (error: unknown) => showToast(ipcErrorMessage(error), 'error'),
          onGoToLine: openGoToLine,
          onBeginMutation: mutations.begin,
          onCopyRelativePath: () => api.copyToClipboard(activeRelativePath),
          onReveal: () => {
            if (input.projectPath) {
              void api
                .revealWorkspaceEntry(input.projectPath, activeRelativePath)
                .catch((error: unknown) => showToast(ipcErrorMessage(error), 'error'))
            }
          },
          onClose: input.onClose,
        }}
      />
      <WorkspaceMutationDialog
        state={{
          action: mutations.action,
          path: mutations.path,
          relativePath: activeRelativePath,
        }}
        actions={{
          onPathChange: mutations.setPath,
          onApply: () => void mutations.apply(),
          onClose: mutations.close,
        }}
      />
      <GoToLineDialog
        open={navigation.goToLineOpen}
        value={navigation.goToLineValue}
        onValueChange={navigation.setGoToLineValue}
        onApply={navigation.goToLine}
        onClose={() => navigation.setGoToLineOpen(false)}
      />
      <WorkspaceFilePanelBody
        state={{
          workspaceTreeOpen,
          projectPath: input.projectPath,
          relativePath: activeRelativePath,
          requestedPath: input.relativePath,
          resolving: resolved.resolving,
          ambiguousMatches: resolved.ambiguousMatches,
          line: input.line,
        }}
        actions={{ onOpenFile: input.onOpenFile, onMoveEntry: moveEntry }}
      />
    </div>
  )
}
