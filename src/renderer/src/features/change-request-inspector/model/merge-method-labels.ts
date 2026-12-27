import type { ChangeRequestMergeMethod } from '@shared/types/change-request'

/** Each merge method in the words of the host's own merge button, in the detail and the inspector. */
export const MERGE_METHOD_LABEL: Readonly<Record<ChangeRequestMergeMethod, string>> = {
  merge: 'Create a merge commit',
  squash: 'Squash and merge',
  rebase: 'Rebase and merge',
}
