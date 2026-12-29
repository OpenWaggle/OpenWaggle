import { type IssueCapabilities, NO_ISSUE_CAPABILITIES } from '@shared/types/issue-tracker'

export const GITHUB_ISSUE_CAPABILITIES: IssueCapabilities = {
  ...NO_ISSUE_CAPABILITIES,
  listStates: ['open', 'closed', 'all'],
  hostWideList: true,
  hostListFilters: ['repositories', 'labels', 'author', 'assignee', 'search'],
  comments: true,
  create: true,
  edit: true,
  editComment: true,
  editState: true,
  stateReasons: true,
  labels: true,
  assignees: true,
  templates: true,
  reactions: true,
  images: true,
  viewerPermissions: true,
}
