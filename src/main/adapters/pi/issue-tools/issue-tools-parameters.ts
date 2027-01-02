import { type Static, type TProperties, Type } from 'typebox'

/*
 * The agent's issue tools as the model sees them (issue #702, story 65): eight deferred tools
 * with strict flat TypeBox schemas (`additionalProperties: false`) so every provider accepts them.
 * Only registration and schemas stay in the main bundle; execution loads in
 * `pull-request-tools-module.js`.
 */

const MAX_URL_LENGTH = 2_048
const MAX_NAME_LENGTH = 512
const MAX_TEXT_LENGTH = 65_536
const MAX_TITLE_LENGTH = 1_024
const MAX_LIST_ITEMS = 50
const MAX_LIST_LIMIT = 100
const MIN_REPOSITORY_LENGTH = 3

const text = (description: string) =>
  Type.String({ minLength: 1, maxLength: MAX_TEXT_LENGTH, description })
const names = (description: string) =>
  Type.Array(Type.String({ minLength: 1, maxLength: MAX_NAME_LENGTH }), {
    maxItems: MAX_LIST_ITEMS,
    description,
  })
const repository = Type.String({
  minLength: MIN_REPOSITORY_LENGTH,
  maxLength: MAX_NAME_LENGTH,
  description: '"owner/name" on this Session\'s remote host. Default: the remote\'s repository.',
})

const target = {
  url: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: MAX_URL_LENGTH,
      description: 'Web address of the issue.',
    }),
  ),
  number: Type.Optional(
    Type.Integer({ minimum: 1, description: "Issue number, in repository or the remote's." }),
  ),
  repository: Type.Optional(repository),
} satisfies TProperties

function strict<Properties extends TProperties>(properties: Properties) {
  return Type.Object(properties, { additionalProperties: false })
}

const listParameters = strict({
  repository: Type.Optional(repository),
  state: Type.Optional(Type.Enum(['open', 'closed', 'all'], { description: 'Default open.' })),
  involving: Type.Optional(
    Type.Enum(['involved', 'authored', 'assigned', 'mentioned'], {
      description: "The signed-in account's issues across the remote's host.",
    }),
  ),
  labels: Type.Optional(names('Filter by label names.')),
  author: Type.Optional(Type.String({ minLength: 1, maxLength: MAX_NAME_LENGTH })),
  assignee: Type.Optional(Type.String({ minLength: 1, maxLength: MAX_NAME_LENGTH })),
  search: Type.Optional(Type.String({ minLength: 1, maxLength: MAX_NAME_LENGTH })),
  limit: Type.Optional(
    Type.Integer({ minimum: 1, maximum: MAX_LIST_LIMIT, description: 'Default 30.' }),
  ),
  cursor: Type.Optional(Type.String({ minLength: 1, maxLength: MAX_URL_LENGTH })),
})

const readParameters = strict({
  ...target,
  includeComments: Type.Optional(
    Type.Boolean({ description: 'Include issue comments. Default true.' }),
  ),
  cursor: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: MAX_URL_LENGTH,
      description: 'Pagination cursor for comments.',
    }),
  ),
})

const createParameters = strict({
  title: Type.String({ minLength: 1, maxLength: MAX_TITLE_LENGTH }),
  body: Type.Optional(text('Issue description in Markdown.')),
  labels: Type.Optional(names('Label names to apply.')),
  assignees: Type.Optional(names('Assignee logins.')),
  repository: Type.Optional(repository),
})

const commentParameters = strict({
  ...target,
  body: text('Comment text in Markdown.'),
})

const updateParameters = strict({
  ...target,
  title: Type.Optional(Type.String({ minLength: 1, maxLength: MAX_TITLE_LENGTH })),
  body: Type.Optional(text('New issue body; replaces the previous body.')),
  state: Type.Optional(
    Type.Enum(['open', 'closed'], { description: 'Close or reopen the issue.' }),
  ),
  stateReason: Type.Optional(
    Type.Enum(['completed', 'not-planned', 'reopened'], {
      description: 'Optional state reason when changing state on hosts that support it.',
    }),
  ),
  addLabels: Type.Optional(names('Label names to add.')),
  removeLabels: Type.Optional(names('Label names to remove.')),
  addAssignees: Type.Optional(names('Assignee logins to add.')),
  removeAssignees: Type.Optional(names('Assignee logins to remove.')),
})

const linkParameters = strict({
  url: Type.String({
    minLength: 1,
    maxLength: MAX_URL_LENGTH,
    description: 'Web address of the issue to link to this Session.',
  }),
})

const unlinkParameters = strict({
  url: Type.String({
    minLength: 1,
    maxLength: MAX_URL_LENGTH,
    description: 'Web address of the issue to unlink from this Session.',
  }),
})

const watchParameters = strict({
  ...target,
  action: Type.Optional(
    Type.Enum(['start', 'stop', 'list'], {
      description:
        '"start" (default) watches the issue, "stop" ends the watch, "list" shows this Session\'s watches (no issue needed).',
    }),
  ),
})

export type IssueListParameters = Static<typeof listParameters>
export type IssueReadParameters = Static<typeof readParameters>
export type IssueCreateParameters = Static<typeof createParameters>
export type IssueCommentParameters = Static<typeof commentParameters>
export type IssueUpdateParameters = Static<typeof updateParameters>
export type IssueLinkParameters = Static<typeof linkParameters>
export type IssueUnlinkParameters = Static<typeof unlinkParameters>
export type IssueWatchParameters = Static<typeof watchParameters>

export const ISSUE_TOOL_PARAMETERS = {
  issue_list: listParameters,
  issue_read: readParameters,
  issue_create: createParameters,
  issue_comment: commentParameters,
  issue_update: updateParameters,
  issue_link: linkParameters,
  issue_unlink: unlinkParameters,
  issue_watch: watchParameters,
}

const TARGET_NOTE = 'Name the issue by url, or by number (with optional repository).'
const WRITE_NOTE = 'Asks the user unless the Session is YOLO.'

export const ISSUE_TOOLS = [
  {
    name: 'issue_list',
    label: 'List issues',
    description:
      "List a repository's issues by state and filters (default: this Session's remote), or with involving the signed-in account's issues across the host.",
    parameters: listParameters,
  },
  {
    name: 'issue_read',
    label: 'Read issue',
    description: `Read an issue's details, labels, assignees and comments. ${TARGET_NOTE}`,
    parameters: readParameters,
  },
  {
    name: 'issue_create',
    label: 'Create issue',
    description: `Create a new issue and link it to this Session. Default target: this Session's remote repository. ${WRITE_NOTE}`,
    parameters: createParameters,
  },
  {
    name: 'issue_comment',
    label: 'Comment on issue',
    description: `Add a comment to an issue. ${TARGET_NOTE} ${WRITE_NOTE}`,
    parameters: commentParameters,
  },
  {
    name: 'issue_update',
    label: 'Update issue',
    description: `Edit an issue's title, body, labels, assignees, or open/closed state (and stateReason). ${TARGET_NOTE} ${WRITE_NOTE}`,
    parameters: updateParameters,
  },
  {
    name: 'issue_link',
    label: 'Link issue',
    description: 'Link an issue URL to this Session so it appears in the sidebar and Summary.',
    parameters: linkParameters,
  },
  {
    name: 'issue_unlink',
    label: 'Unlink issue',
    description: 'Unlink an issue URL from this Session.',
    parameters: unlinkParameters,
  },
  {
    name: 'issue_watch',
    label: 'Watch issue',
    description: `Have OpenWaggle watch an issue for this Session, when the user asks you to watch it, follow it or tell them when it moves. The issue is linked to this Session if it is not yet. OpenWaggle reads it every 2 minutes and, once this Session is idle, starts a Run with a message that says what changed: new comments by others (not yours; a CodeRabbit summary or review-limit notice with no failed pre-merge check and a Vercel table of only ready, building or skipped deployments are left out), the issue closing or reopening, labels or assignees added or removed. A close is reported and the watch goes on, so a reopen reaches you; it ends when the issue is unlinked, its reads keep failing, or 10 wakes in a row brought only comments. After starting one, finish your turn: do not poll, sleep or wait. A wake is never permission to close, reopen or relabel the issue. ${TARGET_NOTE} "stop" ends the watch; "list" shows this Session's watches.`,
    parameters: watchParameters,
  },
] as const

export type IssueToolName = (typeof ISSUE_TOOLS)[number]['name']
