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
const shortText = (description: string) =>
  Type.String({ minLength: 1, maxLength: MAX_NAME_LENGTH, description })
const urlText = (description: string) =>
  Type.String({ minLength: 1, maxLength: MAX_URL_LENGTH, description })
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
  url: Type.Optional(urlText('Web address of the pull or merge request.')),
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
  path: Type.Optional(urlText("diff: this file's patch.")),
  cursor: Type.Optional(urlText('files/diff: nextCursor.')),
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
  title: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: MAX_TITLE_LENGTH,
      description: 'Required unless inspectTemplates is true.',
    }),
  ),
  body: Type.Optional(text('Description, Markdown.')),
  template: Type.Optional(
    shortText(
      'Template name or path: used when body is omitted; with inspectTemplates, the one whose body is returned.',
    ),
  ),
  inspectTemplates: Type.Optional(
    Type.Boolean({
      description:
        'Read-only: return the writing conventions and the list of local PR/MR templates (bodies only for the template named) without creating a request.',
    }),
  ),
  base: Type.Optional(shortText('Default: the repository default branch.')),
  head: Type.Optional(shortText("Pushed branch. Default: this Session's branch.")),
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

const watchParameters = strict({
  ...target,
  action: Type.Optional(
    Type.Enum(['start', 'stop', 'list'], {
      description: 'Default "start"; starting again changes until.',
    }),
  ),
  until: Type.Optional(
    Type.Enum(['checks', 'closed'], {
      description:
        'start: "checks" ends when the checks on the head commit finish; "closed" (default) when the request merges or closes.',
    }),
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
export type PullRequestWatchParameters = Static<typeof watchParameters>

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
  pull_request_watch: watchParameters,
}

const WRITE_NOTE = 'Asks the user unless the Session is YOLO.'
/** Said once, in the tools the agent would otherwise reach for `gh pr` or `glab mr` to do. */
const NOT_THE_SHELL =
  "Prefer these pull_request_* tools to gh, glab or src in the shell: they use the same account and cache as OpenWaggle's interface."

/** The tools, in the order they register, under one announcement line (source_control's). */
export const PULL_REQUEST_TOOLS = [
  {
    name: 'pull_request_read',
    label: 'Read pull request',
    description: `Read a pull request (GitHub, TanStack Source) or merge request (GitLab) in one call. ${NOT_THE_SHELL} ${TARGET_NOTE} sections: summary (state, headCommit, merge readiness, description), conversation, threads (review threads with ids), checks, files (paged), diff (patches; path for one file). A cut section says how to ask for the rest.`,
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
    description: `Open a pull or merge request for a branch already pushed (it never pushes; push first) and link it to this Session. Call with inspectTemplates: true first (read-only) to inspect local PR/MR templates and writing conventions. Default target: this Session's remote repository. Use it, not gh pr create, so the request appears in the Session. ${WRITE_NOTE}`,
    parameters: createParameters,
  },
  {
    name: 'pull_request_update',
    label: 'Update pull request',
    description: `Change a request: title, body, base, draft or ready, labels, reviewers, close or reopen, as far as its host allows. ${TARGET_NOTE} ${WRITE_NOTE}`,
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
  {
    name: 'pull_request_watch',
    label: 'Watch pull request',
    description: `Have OpenWaggle watch a pull or merge request for this Session, when the user asks you to watch it, babysit it or see it through. OpenWaggle reads it every 2 minutes and, once this Session is idle, starts a Run with a message that says what changed (failed checks with log tails, new comments and reviews, a conflict, the merge or close) and what to do. It leaves out bot notices that ask for nothing: a CodeRabbit summary, acknowledgement or review-limit notice with no failed pre-merge check, and a Vercel table whose deployments all succeeded, are building or were skipped; a bot's review or line comment still comes. When a head commit shows no checks for 10 minutes on a request that ran checks before, it says so once; a push whose files every workflow's path filter skips, such as a docs-only change, brings that message too, and it needs no fix. After starting one, finish your turn: do not poll, sleep or wait. A wake is never permission to merge. ${TARGET_NOTE} "stop" ends the watch; "list" shows this Session's watches.`,
    parameters: watchParameters,
  },
] as const

export type PullRequestToolName = (typeof PULL_REQUEST_TOOLS)[number]['name']
