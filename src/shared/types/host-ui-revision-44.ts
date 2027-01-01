import type { IpcInvokeChannel } from './ipc'

/**
 * Revision 44 adds Favorite projects and Project use to the new session modal (CONTEXT.md,
 * "Favorite project", "Project use", "Project icon"). `sessions:project-use` reads how many
 * Sessions the person started in each project in the last 30 days, and `settings:update` takes
 * `favoriteProjects` and `useGitHostProjectAvatars`. A revision-43 Host knows neither the channel
 * nor the two setting keys and decodes both strictly, so the window narrows to 44.
 */
export const HOST_UI_REVISION_44_PROJECT_USE_CHANNELS = [
  'sessions:project-use',
] as const satisfies readonly IpcInvokeChannel[]

export const HOST_UI_REVISION_44_READ_ONLY_CHANNELS = HOST_UI_REVISION_44_PROJECT_USE_CHANNELS

export const HOST_UI_REVISION_44_REQUIRED_CHANNELS = [
  ...HOST_UI_REVISION_44_PROJECT_USE_CHANNELS,
] as const satisfies readonly IpcInvokeChannel[]

/** The setting keys a revision-43 Host would refuse in `settings:update`. */
export const HOST_UI_REVISION_44_SETTING_KEYS = [
  'favoriteProjects',
  'useGitHostProjectAvatars',
] as const
