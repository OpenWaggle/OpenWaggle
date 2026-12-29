import { type IssueCapabilities, NO_ISSUE_CAPABILITIES } from '@shared/types/issue-tracker'

export const TANSTACK_SOURCE_ISSUE_CAPABILITIES: IssueCapabilities = {
  ...NO_ISSUE_CAPABILITIES,
  listStates: ['open', 'closed', 'all'],
  hostWideList: true,
  hostListFilters: ['repositories', 'labels', 'author', 'search'],
  comments: true,
  create: true,
  edit: true,
  editComment: true,
  editState: true,
  labels: true,
  assignees: true,
}
