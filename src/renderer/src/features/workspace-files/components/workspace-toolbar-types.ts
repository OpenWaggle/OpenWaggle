import type {
  WorkspaceTextEncoding,
  WorkspaceTextFileReadResult,
} from '@shared/types/workspace-files'
import type { SaveStatus } from '../hooks/useWorkspaceFileEditing'

export interface EditorToolbarState {
  readonly status: SaveStatus
  readonly errorMessage: string | null
  readonly wordWrap: boolean
  readonly canPreview: boolean
  readonly preview: boolean
  readonly language: string
  readonly encoding: WorkspaceTextEncoding
  readonly lineEnding: WorkspaceTextFileReadResult['fidelity']['lineEnding']
  readonly focusedEdit: boolean
}

export interface EditorToolbarActions {
  readonly onReload: () => void
  readonly onCompare: () => void
  readonly onRestoreDraft: () => void
  readonly onRetry: () => void
  readonly onToggleWrap: () => void
  readonly onTogglePreview: () => void
  readonly onLanguageChange: (language: string) => void
  readonly onAssociateLanguagePattern: () => void
  readonly onReopenEncoding: (encoding: WorkspaceTextEncoding) => void
  readonly onSaveEncoding: (encoding: WorkspaceTextEncoding) => void
  readonly onBeginEdit: () => void
  readonly onFinishEdit: () => void
}
