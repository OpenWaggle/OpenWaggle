import type { SourceControlProviderId } from '@shared/types/change-request'
import type { Settings } from '@shared/types/settings'
import { type SourceControlSettingsPatch, sourceControlHostKey } from '@shared/types/source-control'
import { isKnownGitHubHost, sourceControlHostName } from '@shared/utils/change-request-url'

export type SourceControlSettings = Pick<
  Settings,
  | 'changeRequestOpenDestination'
  | 'changeRequestOpenDestinationByProject'
  | 'sourceControlHostProviders'
  | 'sourceControlDetectedHostProviders'
  | 'sourceControlRepositoryAccounts'
  | 'sourceControlChangeRequestRepositories'
  | 'sourceControlProjectDeclarations'
>

/** Reads and writes the source-control Settings in whichever process owns them. */
export interface SourceControlSettingsAccess {
  readonly read: () => Promise<SourceControlSettings>
  /** Atomically set or remove single entries against the latest stored value. */
  readonly patch: (patch: SourceControlSettingsPatch) => Promise<void>
}

/** The resolution view of the Settings, with the detected-host cache as its only write. */
export function resolutionPreferences(access: SourceControlSettingsAccess) {
  return {
    read: async () => {
      const settings = await access.read()
      return {
        userChoices: settings.sourceControlHostProviders,
        detectedHosts: settings.sourceControlDetectedHostProviders,
        projectDeclarations: settings.sourceControlProjectDeclarations,
      }
    },
    rememberDetectedHost: async (host: string, provider: SourceControlProviderId) => {
      const key = sourceControlHostKey(host)
      const current = (await access.read()).sourceControlDetectedHostProviders
      if (current[key] === provider) return
      await access.patch({ sourceControlDetectedHostProviders: { [key]: provider } })
    },
  }
}

/**
 * Whether Settings make a host GitHub: GitHub by name, or a host the person chose GitHub for, or
 * one detected as GitHub once they confirmed it. A choice in Settings outranks a detection.
 */
export function settingsGitHubHostTest(settings: SourceControlSettings) {
  const userChoices = settings.sourceControlHostProviders
  const detected = settings.sourceControlDetectedHostProviders
  return (host: string) => {
    const key = sourceControlHostKey(host)
    const bare = sourceControlHostName(key)
    if (isKnownGitHubHost(bare)) return true
    const chosen = userChoices[bare] ?? userChoices[key]
    if (chosen !== undefined) return chosen === 'github'
    return (detected[bare] ?? detected[key]) === 'github'
  }
}
