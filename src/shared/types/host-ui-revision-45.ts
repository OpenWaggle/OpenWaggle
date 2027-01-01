/**
 * Revision 45 adds background repository cloning from a connected host picker or a Git URL
 * (issue #702 story 67): listing connected hosts and their repositories, inspecting a pasted
 * HTTPS/SSH clone URL with existing-project detection, starting and tracking background clones
 * (`start-clone`, `list-active`, `retry`, `dismiss`), and terminal clone phases (`done`, `failed`,
 * `cancelled`) with background clone snapshots on `repository-clone-progress`.
 *
 * All new operations share the existing `change-requests:repository-clone` channel, keeping
 * preload bytes unchanged while gating revision-45 actions by action name.
 */
export const HOST_UI_REVISION_45_REPOSITORY_CLONE_ACTIONS = [
  'list-hosts',
  'list-repositories',
  'inspect-url',
  'start-clone',
  'list-active',
  'retry',
  'dismiss',
] as const
