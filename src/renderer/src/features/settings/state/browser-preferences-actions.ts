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
  return {
    setUpdateChannel: async (value) => {
      await persistSetting('updateChannel', value, set)
      await api.checkForUpdates(value)
    },
    setUsageStatisticsEnabled: (value) => persistSetting('usageStatisticsEnabled', value, set),
    setDesktopNotifications: (value) => persistSetting('desktopNotifications', value, set),
    setDefaultAuthorizationMode: (value) => persistSetting('defaultAuthorizationMode', value, set),
    setDefaultWorkspaceKind: (value) => persistSetting('defaultWorkspaceKind', value, set),
    setAutomaticWorktreeRemoval: (value) => persistSetting('automaticWorktreeRemoval', value, set),
    setMultiAgentEnabled: (value) => persistSetting('multiAgentEnabled', value, set),
    setSessionHostParentConcurrencyLimit: (value) =>
      persistSetting('sessionHostParentConcurrencyLimit', value, set),
    setSessionHostRunCeiling: (value) => persistSetting('sessionHostRunCeiling', value, set),
    setSessionHostIdleGracePeriodMs: (value) =>
      persistSetting('sessionHostIdleGracePeriodMs', value, set),
    setDiffSyntaxTheme: (value) => persistSetting('diffSyntaxTheme', value, set),
    setDiffView: (value) => persistSetting('diffView', value, set),
    setDiffWrapLines: (value) => persistSetting('diffWrapLines', value, set),
    setRightPanelRailVisibleWhenClosed: (value) =>
      persistSetting('rightPanelRailVisibleWhenClosed', value, set),
    setCompactionThresholdPercent: (value) =>
      persistSetting('compactionThresholdPercent', value, set),
    setCodemodeEnabled: (value) => persistSetting('codemodeEnabled', value, set),
    setCacheWarming: (value) => persistSetting('cacheWarming', value, set),
    setSessionTitleModel: (value) => persistSetting('sessionTitleModel', value, set),
    setChatInstructions: (value) => persistSetting('chatInstructions', value, set),
    setBrowserLinkTarget: (value) => persistSetting('browserLinkTarget', value, set),
    setBrowserProfiles: (profiles) => persistBrowserProfiles(profiles, set),
    setBrowserDefaultProfileId: (value) => persistSetting('browserDefaultProfileId', value, set),
    setBrowserDefaultViewport: (value) => persistSetting('browserDefaultViewport', value, set),
    setBrowserDefaultZoomFactor: (value) => persistSetting('browserDefaultZoomFactor', value, set),
    setBrowserDefaultAppearance: (value) => persistSetting('browserDefaultAppearance', value, set),
    setBrowserRecordingFrameRate: (value) =>
      persistSetting('browserRecordingFrameRate', value, set),
    setBrowserAutoShowFloatingPreview: (value) =>
      persistSetting('browserAutoShowFloatingPreview', value, set),
    setEnableAgentBrowserAccess: (value) => persistSetting('enableAgentBrowserAccess', value, set),
    setWebSearch: (value) => persistSetting('webSearch', value, set),
    setVoiceLanguage: (value) => persistSetting('voiceLanguage', value, set),
    setResumeAtUsageLimitReset: (value) => persistSetting('resumeAtUsageLimitReset', value, set),
  } satisfies BrowserAndScalarActions
}
