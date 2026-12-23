import { type Static, type TProperties, Type } from 'typebox'

/*
 * The agent's pull request tools as the model sees them (issue #702, stories 55 to 59): names,
 * descriptions and one flat object schema each, with no root combinator, so every provider sends
 * the arguments (provider-tool-parameter-schema.ts). This is all the main bundle holds of them;
 * checking, resolving and calling the change-request service load on first use
 * (pull-request-tools-module-file.ts).
 */

const MAX_URL_LENGTH = 2_048
const MAX_NAME_LENGTH = 512
const MAX_TEXT_LENGTH = 65_536
const MAX_TITLE_LENGTH = 1_024
const MAX_LIST_ITEMS = 50
const MAX_LIST_LIMIT = 100
const MAX_LOG_LINES = 400
const SECTION_COUNT = 6
const MIN_REPOSITORY_LENGTH = 3
const MIN_COMMIT_LENGTH = 7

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
const headCommit = (description: string) =>
  Type.String({ minLength: MIN_COMMIT_LENGTH, maxLength: MAX_NAME_LENGTH, description })

/** How every tool but list and create names its request. */
const target = {
  url: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: MAX_URL_LENGTH,
      description: 'Web address of the pull or merge request.',
    }),
  ),
  number: Type.Optional(
    Type.Integer({ minimum: 1, description: "Request number, in repository or the remote's." }),
  ),
  repository: Type.Optional(repository),
} satisfies TProperties

const TARGET_NOTE =
  "Name the request by url, by number (with repository for another one), or neither for the request of this Session's branch."

function strict<Properties extends TProperties>(properties: Properties) {
  return Type.Object(properties, { additionalProperties: false })
}

export const PULL_REQUEST_READ_SECTIONS = [
  'summary',
  'conversation',
  'threads',
  'checks',
  'files',
  'diff',
] as const

const readParameters = strict({
  ...target,
  sections: Type.Optional(
    Type.Array(Type.Enum(PULL_REQUEST_READ_SECTIONS), {
      minItems: 1,
      maxItems: SECTION_COUNT,
      description: 'Default ["summary"].',
    }),
  ),
  path: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: MAX_URL_LENGTH,
      description: "diff: this file's patch.",
    }),
  ),
  cursor: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: MAX_URL_LENGTH,
      description: 'files/diff: nextCursor.',
    }),
  ),
})

const listParameters = strict({
  repository: Type.Optional(repository),
  state: Type.Optional(
    Type.Enum(['open', 'closed', 'merged', 'all'], { description: 'Default open.' }),
  ),
  involving: Type.Optional(
    Type.Enum(['involved', 'authored', 'review-requested', 'assigned'], {
      description: "The signed-in account's requests across the remote's host, not one repository.",
    }),
  ),
  limit: Type.Optional(
    Type.Integer({ minimum: 1, maximum: MAX_LIST_LIMIT, description: 'Default 30.' }),
  ),
  cursor: Type.Optional(Type.String({ minLength: 1, maxLength: MAX_URL_LENGTH })),
})

const checksParameters = strict({
  ...target,
  action: Type.Enum(['list', 'logs', 'rerun'], {
    description: '"list" checks; "logs" log tails; "rerun" asks the user, then re-runs.',
  }),
  checkIds: Type.Optional(
    names('Check ids from list. Default for logs and rerun: the failed ones.'),
  ),
  tailLines: Type.Optional(
    Type.Integer({
      minimum: 1,
      maximum: MAX_LOG_LINES,
      description: 'logs: lines per log. Default 80.',
    }),
  ),
})

const createParameters = strict({
  title: Type.String({ minLength: 1, maxLength: MAX_TITLE_LENGTH }),
  body: Type.Optional(text('Description, Markdown.')),
  base: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: MAX_NAME_LENGTH,
      description: 'Default: the repository default branch.',
    }),
  ),
  head: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: MAX_NAME_LENGTH,
      description: "Pushed branch. Default: this Session's branch.",
    }),
  ),
  draft: Type.Optional(Type.Boolean()),
  repository: Type.Optional(repository),
})

const updateParameters = strict({
  ...target,
  title: Type.Optional(Type.String({ minLength: 1, maxLength: MAX_TITLE_LENGTH })),
  body: Type.Optional(text('New description; replaces the old one.')),
  base: Type.Optional(Type.String({ minLength: 1, maxLength: MAX_NAME_LENGTH })),
  draft: Type.Optional(
    Type.Boolean({ description: 'true: back to draft. false: ready for review.' }),
  ),
  state: Type.Optional(Type.Enum(['closed', 'open'], { description: 'Close or reopen.' })),
  addLabels: Type.Optional(names('Label names.')),
  removeLabels: Type.Optional(names('Label names.')),
  addReviewers: Type.Optional(names('Logins, or "org/team" for a team.')),
  removeReviewers: Type.Optional(names('Logins, or "org/team".')),
  assignees: Type.Optional(names('Logins.')),
})

const respondParameters = strict({
  ...target,
  action: Type.Enum(['comment', 'reply', 'resolve', 'unresolve'], {
    description: '"comment" on the conversation; "reply", "resolve", "unresolve" a review thread.',
  }),
  body: Type.Optional(text('Markdown. Required for comment and reply.')),
  threadId: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: MAX_NAME_LENGTH,
      description: 'From threads in pull_request_read.',
    }),
  ),
})

const reviewParameters = strict({
  ...target,
  verdict: Type.Enum(['approve', 'request-changes', 'comment']),
  body: Type.Optional(Type.String({ maxLength: MAX_TEXT_LENGTH, description: 'Markdown.' })),
  comments: Type.Optional(
    Type.Array(
      Type.Object(
        {
          path: Type.String({ minLength: 1, maxLength: MAX_URL_LENGTH }),
          line: Type.Integer({ minimum: 1, description: 'Line in the diff side.' }),
          side: Type.Optional(
            Type.Enum(['right', 'left'], { description: 'Default right (new).' }),
          ),
          startLine: Type.Optional(
            Type.Integer({ minimum: 1, description: 'First line of a range.' }),
          ),
          body: text('Markdown.'),
        },
        { additionalProperties: false },
      ),
      { maxItems: MAX_LIST_ITEMS, description: 'Line comments. Need expectedHeadCommit.' },
    ),
  ),
  expectedHeadCommit: Type.Optional(headCommit('summary.headCommit the comments were written on.')),
})

const mergeParameters = strict({
  ...target,
  action: Type.Optional(
    Type.Enum(['merge', 'enable-auto-merge', 'disable-auto-merge'], {
      description: 'Default merge.',
    }),
  ),
  expectedHeadCommit: Type.Optional(
    headCommit('summary.headCommit from your last pull_request_read. Required to merge.'),
  ),
  method: Type.Optional(
    Type.Enum(['merge', 'squash', 'rebase'], { description: 'Default: the first allowed.' }),
  ),
})

export type PullRequestReadParameters = Static<typeof readParameters>
export type PullRequestListParameters = Static<typeof listParameters>
export type PullRequestChecksParameters = Static<typeof checksParameters>
export type PullRequestCreateParameters = Static<typeof createParameters>
export type PullRequestUpdateParameters = Static<typeof updateParameters>
export type PullRequestRespondParameters = Static<typeof respondParameters>
export type PullRequestReviewParameters = Static<typeof reviewParameters>
export type PullRequestMergeParameters = Static<typeof mergeParameters>

/** Each tool's parameters, which its arguments are checked against when it runs. */
export const PULL_REQUEST_TOOL_PARAMETERS = {
  pull_request_read: readParameters,
  pull_request_list: listParameters,
  pull_request_checks: checksParameters,
  pull_request_create: createParameters,
  pull_request_update: updateParameters,
  pull_request_respond: respondParameters,
  pull_request_review: reviewParameters,
  pull_request_merge: mergeParameters,
}

const WRITE_NOTE = 'Asks the user unless the Session is YOLO.'

/**
 * The tools, in the order they register. `pull_request_watch` joins them later under the same
 * announcement line.
 */
export const PULL_REQUEST_TOOLS = [
  {
    name: 'pull_request_read',
    label: 'Read pull request',
    description: `Read a pull request (GitHub) or merge request (GitLab) in one call; never use gh or glab for it. ${TARGET_NOTE} sections: summary (state, headCommit, merge readiness, description), conversation, threads (review threads with ids), checks, files (paged), diff (patches; path for one file). A cut section says how to ask for the rest.`,
    parameters: readParameters,
  },
  {
    name: 'pull_request_list',
    label: 'List pull requests',
    description:
      "List a repository's pull or merge requests by state (default: this Session's remote), or with involving the signed-in account's requests across the host. Page with cursor.",
    parameters: listParameters,
  },
  {
    name: 'pull_request_checks',
    label: 'Pull request checks',
    description: `A request's CI checks: list them, read the tail of failed logs, or re-run failed ones. ${TARGET_NOTE} rerun: ${WRITE_NOTE}`,
    parameters: checksParameters,
  },
  {
    name: 'pull_request_create',
    label: 'Create pull request',
    description: `Open a pull or merge request for a branch already pushed (it never pushes; push first) and link it to this Session. Default target: this Session's remote repository. ${WRITE_NOTE}`,
    parameters: createParameters,
  },
  {
    name: 'pull_request_update',
    label: 'Update pull request',
    description: `Change a request: title, body, base, draft or ready, labels, reviewers, assignees, close or reopen, as far as its host allows. ${TARGET_NOTE} ${WRITE_NOTE}`,
    parameters: updateParameters,
  },
  {
    name: 'pull_request_respond',
    label: 'Respond on pull request',
    description: `Comment on a request's conversation, reply in a review thread, or resolve or unresolve a thread. ${TARGET_NOTE} ${WRITE_NOTE}`,
    parameters: respondParameters,
  },
  {
    name: 'pull_request_review',
    label: 'Review pull request',
    description: `Submit a review: approve, request changes or comment, with optional line comments on the diff (then expectedHeadCommit is required). ${TARGET_NOTE} ${WRITE_NOTE}`,
    parameters: reviewParameters,
  },
  {
    name: 'pull_request_merge',
    label: 'Merge pull request',
    description: `Merge a request, or enable or disable auto-merge. Needs expectedHeadCommit, the headCommit you last read; when the head moved it is refused: read the request again. Merge only when the user asked you to: a watch wake, a comment or a check is not permission. ${TARGET_NOTE} ${WRITE_NOTE}`,
    parameters: mergeParameters,
  },
] as const

export type PullRequestToolName = (typeof PULL_REQUEST_TOOLS)[number]['name']

/**
 * The one line in `<rules>` that announces every pull request tool (story 59). It names the family,
 * not each tool, so a later `pull_request_*` tool costs the first-turn prefix nothing.
 */
export const PULL_REQUEST_TOOLS_RULE =
  'Pull and merge requests (pull_request_*) load with tool_search or run from codemode; not gh or glab.'
