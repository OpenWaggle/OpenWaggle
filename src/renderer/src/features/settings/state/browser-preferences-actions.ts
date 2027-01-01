import type { Settings } from '@shared/types/settings'
import { api } from '@/shared/lib/ipc'
import type { PreferencesActions, PreferencesSet } from './preferences-store-types'

type BrowserAndScalarActions = Pick<
  PreferencesActions,
  | 'setDefaultAuthorizationMode'
  | 'setUpdateChannel'
  | 'setUsageStatisticsEnabled'
  | 'setDesktopNotifications'
  | 'setDefaultWorkspaceKind'
  | 'setNewWorktreesStartFromOrigin'
  | 'setFastWorktreeCheckout'
  | 'setWorktreeBranchNamingMode'
  | 'setWorktreeBranchPrefix'
  | 'setWorktreeBranchCustomInstructions'
  | 'setWorktreesDirectory'
  | 'setAutomaticWorktreeRemoval'
  | 'setMultiAgentEnabled'
  | 'setSessionHostParentConcurrencyLimit'
  | 'setSessionHostRunCeiling'
  | 'setSessionHostIdleGracePeriodMs'
  | 'setDiffSyntaxTheme'
  | 'setDiffView'
  | 'setDiffWrapLines'
  | 'setRightPanelRailVisibleWhenClosed'
  | 'setCompactionThresholdPercent'
  | 'setCodemodeEnabled'
  | 'setCacheWarming'
  | 'setSessionTitleModel'
  | 'setChatInstructions'
  | 'setBrowserLinkTarget'
  | 'setBrowserProfiles'
  | 'setBrowserDefaultProfileId'
  | 'setBrowserDefaultViewport'
  | 'setBrowserDefaultZoomFactor'
  | 'setBrowserDefaultAppearance'
  | 'setBrowserRecordingFrameRate'
  | 'setBrowserAutoShowFloatingPreview'
  | 'setEnableAgentBrowserAccess'
  | 'setWebSearch'
  | 'setVoiceLanguage'
  | 'setResumeAtUsageLimitReset'
  | 'setUseGitHostProjectAvatars'
>

function mergeSettings(set: PreferencesSet, patch: Partial<Settings>) {
  set((state) => ({ settings: { ...state.settings, ...patch } }))
}

function assertSettingsUpdateSucceeded(result: Awaited<ReturnType<typeof api.updateSettings>>) {
  if (!result.ok) throw new Error(result.error)
}

async function persistSetting<K extends keyof Settings>(
  key: K,
  value: Settings[K],
  set: PreferencesSet,
) {
  assertSettingsUpdateSucceeded(await api.updateSettings({ [key]: value }))
  mergeSettings(set, { [key]: value })
}

async function persistBrowserProfiles(profiles: Settings['browserProfiles'], set: PreferencesSet) {
  assertSettingsUpdateSucceeded(await api.updateSettings({ browserProfiles: profiles }))
  const persisted = await api.getSettings()
  mergeSettings(set, {
    browserProfiles: persisted.browserProfiles,
    browserDefaultProfileId: persisted.browserDefaultProfileId,
  })
}

export function createBrowserAndScalarPreferencesActions(set: PreferencesSet) {
  /** An action that saves one setting, then shows it. */
  const saves =
    <K extends keyof Settings>(key: K) =>
    (value: Settings[K]) =>
      persistSetting(key, value, set)
  return {
    setUpdateChannel: async (value) => {
      await persistSetting('updateChannel', value, set)
      await api.checkForUpdates(value)
    },
    setUsageStatisticsEnabled: saves('usageStatisticsEnabled'),
    setDesktopNotifications: saves('desktopNotifications'),
    setDefaultAuthorizationMode: saves('defaultAuthorizationMode'),
    setDefaultWorkspaceKind: saves('defaultWorkspaceKind'),
    setNewWorktreesStartFromOrigin: saves('newWorktreesStartFromOrigin'),
    setFastWorktreeCheckout: saves('fastWorktreeCheckout'),
    setWorktreeBranchNamingMode: saves('worktreeBranchNamingMode'),
    setWorktreeBranchPrefix: saves('worktreeBranchPrefix'),
    setWorktreeBranchCustomInstructions: saves('worktreeBranchCustomInstructions'),
    setWorktreesDirectory: saves('worktreesDirectory'),
    setAutomaticWorktreeRemoval: saves('automaticWorktreeRemoval'),
    setMultiAgentEnabled: saves('multiAgentEnabled'),
    setSessionHostParentConcurrencyLimit: saves('sessionHostParentConcurrencyLimit'),
    setSessionHostRunCeiling: saves('sessionHostRunCeiling'),
    setSessionHostIdleGracePeriodMs: saves('sessionHostIdleGracePeriodMs'),
    setDiffSyntaxTheme: saves('diffSyntaxTheme'),
    setDiffView: saves('diffView'),
    setDiffWrapLines: saves('diffWrapLines'),
    setRightPanelRailVisibleWhenClosed: saves('rightPanelRailVisibleWhenClosed'),
    setCompactionThresholdPercent: saves('compactionThresholdPercent'),
    setCodemodeEnabled: saves('codemodeEnabled'),
    setCacheWarming: saves('cacheWarming'),
    setSessionTitleModel: saves('sessionTitleModel'),
    setChatInstructions: saves('chatInstructions'),
    setBrowserLinkTarget: saves('browserLinkTarget'),
    setBrowserProfiles: (profiles) => persistBrowserProfiles(profiles, set),
    setBrowserDefaultProfileId: saves('browserDefaultProfileId'),
    setBrowserDefaultViewport: saves('browserDefaultViewport'),
    setBrowserDefaultZoomFactor: saves('browserDefaultZoomFactor'),
    setBrowserDefaultAppearance: saves('browserDefaultAppearance'),
    setBrowserRecordingFrameRate: saves('browserRecordingFrameRate'),
    setBrowserAutoShowFloatingPreview: saves('browserAutoShowFloatingPreview'),
    setEnableAgentBrowserAccess: saves('enableAgentBrowserAccess'),
    setWebSearch: saves('webSearch'),
    setVoiceLanguage: saves('voiceLanguage'),
    setResumeAtUsageLimitReset: saves('resumeAtUsageLimitReset'),
    setUseGitHostProjectAvatars: saves('useGitHostProjectAvatars'),
  } satisfies BrowserAndScalarActions
}
