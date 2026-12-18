import type {
  WorkspaceAbsoluteFileExternalOpenInput,
  WorkspaceFileExternalOpenInput,
} from '@shared/types/workspace-external-editor'
import { Context } from 'effect'
import type { Effect as EffectType } from 'effect/Effect'
import type { WorkspaceFileError } from '../errors'

/**
 * What the desktop window does with a workspace file on the person's desktop: open it in an
 * external editor or reveal it in Finder or Explorer. The window runs these itself with its own
 * desktop UI (ADR 0079); the Session Host never does, so they are not part of
 * `WorkspaceFileService`, which the Host runs too.
 */
export interface WorkspaceFileDesktopActionsShape {
  readonly openFile: (input: WorkspaceFileExternalOpenInput) => EffectType<void, WorkspaceFileError>
  readonly openAbsoluteFile: (
    input: WorkspaceAbsoluteFileExternalOpenInput,
  ) => EffectType<void, WorkspaceFileError>
  readonly revealEntry: (input: {
    readonly projectPath: string
    readonly path: string
  }) => EffectType<void, WorkspaceFileError>
}

export class WorkspaceFileDesktopActions extends Context.Service<
  WorkspaceFileDesktopActions,
  WorkspaceFileDesktopActionsShape
>()('@openwaggle/WorkspaceFileDesktopActions') {}
