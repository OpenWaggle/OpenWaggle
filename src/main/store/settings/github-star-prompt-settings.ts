/**
 * The global `githubStarPromptDismissed` setting: false until the person dismisses or completes
 * the GitHub star prompt, or an authenticated GitHub CLI check shows the repo is already starred.
 */
import { DEFAULT_SETTINGS, type Settings } from '@shared/types/settings'
import { SETTINGS_KEY_GITHUB_STAR_PROMPT_DISMISSED } from './keys'
import { appendChangedSetting, type SettingsPatchWrite } from './settings-patch-writes'

export function resolveGithubStarPromptDismissed(raw: unknown) {
  return typeof raw === 'boolean' ? raw : DEFAULT_SETTINGS.githubStarPromptDismissed
}

export function resolveStoredGithubStarPromptSettings(storedSettings: {
  readonly [SETTINGS_KEY_GITHUB_STAR_PROMPT_DISMISSED]?: unknown
}) {
  return {
    githubStarPromptDismissed: resolveGithubStarPromptDismissed(
      storedSettings[SETTINGS_KEY_GITHUB_STAR_PROMPT_DISMISSED],
    ),
  }
}

export function resolveNextGithubStarPromptSettings(current: Settings, partial: Partial<Settings>) {
  return {
    githubStarPromptDismissed:
      typeof partial.githubStarPromptDismissed === 'boolean'
        ? partial.githubStarPromptDismissed
        : current.githubStarPromptDismissed,
  }
}

export function appendGithubStarPromptSettingsWrites(
  writes: SettingsPatchWrite[],
  partial: Partial<Settings>,
  next: Settings,
) {
  appendChangedSetting(
    writes,
    partial.githubStarPromptDismissed !== undefined,
    SETTINGS_KEY_GITHUB_STAR_PROMPT_DISMISSED,
    next.githubStarPromptDismissed,
  )
}
