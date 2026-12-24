import { isMatching, P } from '@openwaggle/ts-match'
import * as Effect from 'effect/Effect'
import { getSettingsOperation } from '../application/settings-operations'
import { refreshDesktopNotificationBadge } from '../desktop-notification-presenter'
import { createAppCliShimService } from '../services/cli-shim-service'
import { getAppCliShimStatus } from '../services/cli-shim-startup'
import { hostHandle, typedHandle } from './typed-ipc'

/**
 * The attached GUI reads Usage statistics enablement from its Host-hydrated settings cache, so a
 * change to the switch must reach that cache now rather than at the next unrelated settings read:
 * error reports from this process must stop as soon as the user turns statistics off. Desktop
 * notification settings drive this process's badge and focus rule the same way, and the Appearance
 * its windows, menus and dialogs (`app-appearance.ts`).
 */
function rehydrateAfterSettingsThisProcessUses(result: unknown, raw: unknown) {
  if (!isMatching({ ok: true }, result)) return Effect.void
  if (isMatching({ desktopNotifications: P.any }, raw)) {
    // The badge and the focus rule read Settings → Notifications from this process too.
    return getSettingsOperation().pipe(
      Effect.tap(() => Effect.sync(refreshDesktopNotificationBadge)),
      Effect.asVoid,
    )
  }
  const readByThisProcess = P.union(
    { usageStatisticsEnabled: P.boolean },
    { appearancePreferences: P.any },
  )
  if (!isMatching(readByThisProcess, raw)) return Effect.void
  return Effect.asVoid(getSettingsOperation())
}

function registerSettingsCrudHandlers() {
  hostHandle('settings:get')
  hostHandle('settings:update', {
    afterRemote: rehydrateAfterSettingsThisProcessUses,
  })
  hostHandle('settings:set-enabled-models')
}

/** Pi's Session-tree preferences live in its `settings.json` on the Session Host's disk. */
function registerTreePreferenceHandlers() {
  hostHandle('pi-settings:get-tree-filter-mode')
  hostHandle('pi-settings:set-tree-filter-mode')
  hostHandle('pi-settings:get-branch-summary-skip-prompt')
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
