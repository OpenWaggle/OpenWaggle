import type { IpcInvokeChannel } from './ipc'

/** Publishing a local repository to a host; the text below says what a revision-45 Host lacks. */
export const LOCAL_SESSION_REPOSITORY_PUBLISH_REVISION = 46 as const

/**
 * Revision 46 adds publishing a local repository to a connected host (issue #702 story 68):
 * `source-control:repository-publish` inspects local Git state and the hosts and owners it can go
 * to, prepares a confirmation prompt, and after the desktop confirmation creates the repository,
 * adds the Git remote and pushes the current branch. A revision-45 Host does not know the channel
 * and decodes Host UI channel names strictly, so it would refuse the request.
 */
export const HOST_UI_REVISION_46_REPOSITORY_PUBLISH_CHANNELS = [
  'source-control:repository-publish',
] as const satisfies readonly IpcInvokeChannel[]

export type HostUiRepositoryPublishChannel =
  (typeof HOST_UI_REVISION_46_REPOSITORY_PUBLISH_CHANNELS)[number]

export const HOST_UI_REVISION_46_REQUIRED_CHANNELS = [
  ...HOST_UI_REVISION_46_REPOSITORY_PUBLISH_CHANNELS,
] as const satisfies readonly IpcInvokeChannel[]
