import { isMatching, P } from '@diegogbrisa/ts-match'
import * as Effect from 'effect/Effect'
import { getSettingsOperation } from '../application/settings-operations'
import { refreshDesktopNotificationBadge } from '../desktop-notification-presenter'
import { SessionTreePreferencesService } from '../ports/session-tree-preferences-service'
import { createAppCliShimService } from '../services/cli-shim-service'
import { getAppCliShimStatus } from '../services/cli-shim-startup'
import { validateProjectPath } from './project-path-validation'
import { hostHandle, typedHandle } from './typed-ipc'

function validateTreeFilterMode(value: unknown) {
  if (isMatching(P.union('default', 'no-tools', 'user-only', 'labeled-only', 'all'), value)) {
    return Effect.succeed(value)
  }
  return Effect.fail(new Error('Invalid tree filter mode'))
}

/**
 * The attached GUI reads Usage statistics enablement from its Host-hydrated settings cache, so a
 * change to the switch must reach that cache now rather than at the next unrelated settings read:
 * error reports from this process must stop as soon as the user turns statistics off. Desktop
 * notification settings drive this process's badge and focus rule the same way.
 */
function rehydrateAfterUsageStatisticsChange(result: unknown, raw: unknown) {
  if (!isMatching({ ok: true }, result)) return Effect.void
  if (isMatching({ desktopNotifications: P.any }, raw)) {
    // The badge and the focus rule read Settings → Notifications from this process too.
    return getSettingsOperation().pipe(
      Effect.tap(() => Effect.sync(refreshDesktopNotificationBadge)),
      Effect.asVoid,
    )
  }
  if (!isMatching({ usageStatisticsEnabled: P.boolean }, raw)) return Effect.void
  return Effect.asVoid(getSettingsOperation())
}

function registerSettingsCrudHandlers() {
  hostHandle('settings:get')
  hostHandle('settings:update', {
    afterRemote: rehydrateAfterUsageStatisticsChange,
  })
  hostHandle('settings:set-enabled-models')
}

function registerTreePreferenceHandlers() {
  typedHandle('pi-settings:get-tree-filter-mode', (_event, projectPath?: string | null) =>
    Effect.gen(function* () {
      const validatedProjectPath = yield* validateProjectPath(projectPath)
      const preferences = yield* SessionTreePreferencesService
      return yield* preferences.getTreeFilterMode(validatedProjectPath)
    }),
  )

  typedHandle(
    'pi-settings:set-tree-filter-mode',
    (_event, mode: unknown, projectPath?: string | null) =>
      Effect.gen(function* () {
        const validatedMode = yield* validateTreeFilterMode(mode)
        const validatedProjectPath = yield* validateProjectPath(projectPath)
        const preferences = yield* SessionTreePreferencesService
        return yield* preferences.setTreeFilterMode(validatedMode, validatedProjectPath)
      }),
  )

  typedHandle('pi-settings:get-branch-summary-skip-prompt', (_event, projectPath?: string | null) =>
    Effect.gen(function* () {
      const validatedProjectPath = yield* validateProjectPath(projectPath)
      const preferences = yield* SessionTreePreferencesService
      return yield* preferences.getBranchSummarySkipPrompt(validatedProjectPath)
    }),
  )
}

function registerSettingsUtilityHandlers() {
  typedHandle('cli-shim:get-status', () => Effect.tryPromise(() => getAppCliShimStatus()))
  typedHandle('cli-shim:install', () =>
    Effect.tryPromise(() => createAppCliShimService().install()),
  )
  typedHandle('cli-shim:remove', () => Effect.tryPromise(() => createAppCliShimService().remove()))
  hostHandle('settings:test-api-key')
}

export function registerSettingsHandlers() {
  registerSettingsCrudHandlers()
  registerTreePreferenceHandlers()
  registerSettingsUtilityHandlers()
}
