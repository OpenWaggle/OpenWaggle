import type { OpenWaggleApi } from '@shared/types/openwaggle-api'

/** The preload methods behind Linked change requests (issue #702). */
export const PRELOAD_LINKED_CHANGE_REQUEST_METHODS = [
  'listLinkedChangeRequests',
  'listLinkedChangeRequestSummaries',
  'linkChangeRequest',
  'unlinkChangeRequest',
  'startChangeRequestWatch',
  'stopChangeRequestWatch',
  'listHostChangeRequests',
  'readChangeRequestFigure',
  'writeChangeRequest',
  'changeRequestReviewDraft',
  'workOnChangeRequest',
  'readChangeRequestLinkedSessions',
  'listLinkedIssues',
  'listLinkedIssueSummaries',
  'linkIssue',
  'unlinkIssue',
  'readIssue',
  'listHostIssues',
  'writeIssue',
  'createIssue',
  'readIssueTemplates',
  'readIssueLinkedSessions',
  'workOnIssue',
  'repositoryClone',
] as const satisfies readonly (keyof OpenWaggleApi)[]
