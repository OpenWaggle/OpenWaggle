import * as Effect from 'effect/Effect'
import type { SessionOrganizationRequest } from '../ports/session-organization-repository'
import { SettingsService } from '../services/settings-service'

export interface HandoffWorktreeSettings {
  readonly defaultStartFromOrigin?: boolean
  readonly configuredWorktreesRoot?: string | null
}

const EMPTY_HANDOFF_SETTINGS: HandoffWorktreeSettings = {}

export function resolveHandoffWorktreeSettings(
  workspace: Extract<SessionOrganizationRequest['command'], { operation: 'handoff' }>['workspace'],
) {
  if (workspace.mode !== 'new-worktree') return Effect.succeed(EMPTY_HANDOFF_SETTINGS)
  return Effect.serviceOption(SettingsService).pipe(
    Effect.flatMap((settingsService) =>
      settingsService._tag === 'Some'
        ? settingsService.value.get().pipe(
            Effect.map(
              (settings) =>
                ({
                  ...(workspace.startFromOrigin === undefined
                    ? { defaultStartFromOrigin: settings.newWorktreesStartFromOrigin }
                    : {}),
                  configuredWorktreesRoot: settings.worktreesDirectory,
                }) satisfies HandoffWorktreeSettings,
            ),
            Effect.orElseSucceed(() => EMPTY_HANDOFF_SETTINGS),
          )
        : Effect.succeed(EMPTY_HANDOFF_SETTINGS),
    ),
  )
}
