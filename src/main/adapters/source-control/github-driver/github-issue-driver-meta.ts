import { Schema, type SchemaType } from '@shared/schema'
import type {
  IssueRepositoryTarget,
  IssueTarget,
  IssueTemplate,
  IssueTemplatesResult,
} from '@shared/types/issue-tracker'
import type { IssueReactionInput } from '../../../ports/issue-tracker-driver'
import { type GithubSession, ok, repoPath } from './github-driver-context'
import {
  parseGithubMarkdownTemplate,
  parseGithubTemplateConfig,
  parseGithubYamlFormTemplate,
} from './github-issue-templates'

const MAX_CANDIDATES = 100
const MAX_TEMPLATES = 20

export const RestUserSchema = Schema.NullOr(
  Schema.Struct({
    login: Schema.String,
    name: Schema.optionalKey(Schema.NullOr(Schema.String)),
    avatar_url: Schema.optionalKey(Schema.NullOr(Schema.String)),
  }),
)

export const RestLabelSchema = Schema.Struct({
  name: Schema.String,
  color: Schema.optionalKey(Schema.NullOr(Schema.String)),
  description: Schema.optionalKey(Schema.NullOr(Schema.String)),
})

const ContentEntrySchema = Schema.Struct({
  name: Schema.String,
  path: Schema.String,
  type: Schema.String,
})

const FileContentSchema = Schema.Struct({
  content: Schema.optionalKey(Schema.String),
  encoding: Schema.optionalKey(Schema.String),
})

const IssueNodeIdReply = Schema.Struct({
  repository: Schema.NullOr(
    Schema.Struct({ issue: Schema.NullOr(Schema.Struct({ id: Schema.String })) }),
  ),
})

const ReactionMutationReply = Schema.Struct({
  addReaction: Schema.optionalKey(
    Schema.NullOr(Schema.Struct({ subject: Schema.Struct({ id: Schema.String }) })),
  ),
  removeReaction: Schema.optionalKey(
    Schema.NullOr(Schema.Struct({ subject: Schema.Struct({ id: Schema.String }) })),
  ),
})

export function githubRepoOf(target: IssueRepositoryTarget) {
  return {
    provider: 'github' as const,
    host: target.host,
    owner: target.owner,
    repository: target.repository,
  }
}

export async function readGithubIssueLabelCandidates(
  session: GithubSession,
  target: IssueRepositoryTarget,
) {
  const reply = await session.rest({
    path: `${repoPath(githubRepoOf(target))}/labels?per_page=${MAX_CANDIDATES}`,
    schema: Schema.Array(RestLabelSchema),
  })
  if (!reply.ok) return reply
  return ok({
    items: reply.value.data.map((label) => ({
      name: label.name,
      color: label.color ?? null,
      description: label.description ?? null,
    })),
  })
}

export async function readGithubIssueAssigneeCandidates(
  session: GithubSession,
  target: IssueRepositoryTarget,
) {
  const reply = await session.rest({
    path: `${repoPath(githubRepoOf(target))}/assignees?per_page=${MAX_CANDIDATES}`,
    schema: Schema.Array(RestUserSchema),
  })
  if (!reply.ok) return reply
  return ok({
    items: reply.value.data.flatMap((entry) =>
      entry === null
        ? []
        : [{ login: entry.login, name: entry.name ?? null, avatarUrl: entry.avatar_url ?? null }],
    ),
  })
}

const GQL_REACTION: Readonly<Record<IssueReactionInput['content'], string>> = {
  'thumbs-up': 'THUMBS_UP',
  'thumbs-down': 'THUMBS_DOWN',
  laugh: 'LAUGH',
  hooray: 'HOORAY',
  confused: 'CONFUSED',
  heart: 'HEART',
  rocket: 'ROCKET',
  eyes: 'EYES',
}

export async function setGithubIssueReaction(
  session: GithubSession,
  target: IssueTarget,
  input: IssueReactionInput,
) {
  let subjectId = input.subjectId
  if (subjectId === undefined) {
    const idReply = await session.query({
      name: 'IssueNodeId',
      query: `query IssueNodeId($owner: String!, $name: String!, $number: Int!) {
        repository(owner: $owner, name: $name) { issue(number: $number) { id } }
      }`,
      variables: { owner: target.owner, name: target.repository, number: target.number },
      schema: IssueNodeIdReply,
    })
    if (!idReply.ok) return idReply
    subjectId = idReply.value.repository?.issue?.id
    if (subjectId === undefined) {
      return {
        ok: false as const,
        code: 'not-found' as const,
        message: `Issue #${target.number} was not found.`,
      }
    }
  }
  const field = input.reacted ? 'addReaction' : 'removeReaction'
  const reply = await session.mutate({
    name: input.reacted ? 'AddIssueReaction' : 'RemoveIssueReaction',
    query: `mutation ToggleIssueReaction($subjectId: ID!, $content: ReactionContent!) {
      ${field}(input: { subjectId: $subjectId, content: $content }) { subject { id } }
    }`,
    variables: { subjectId, content: GQL_REACTION[input.content] },
    schema: ReactionMutationReply,
  })
  return reply.ok ? ok(null) : reply
}

function decodeGithubFile(file: SchemaType<typeof FileContentSchema>) {
  if (file.content === undefined) return ''
  if (file.encoding === 'base64') {
    return Buffer.from(file.content.replaceAll('\n', ''), 'base64').toString('utf8')
  }
  return file.content
}

async function readRepoFileText(
  session: GithubSession,
  target: IssueRepositoryTarget,
  filePath: string,
) {
  const encodedPath = filePath.split('/').map(encodeURIComponent).join('/')
  const reply = await session.rest({
    path: `${repoPath(githubRepoOf(target))}/contents/${encodedPath}`,
    schema: FileContentSchema,
  })
  if (!reply.ok) return null
  return decodeGithubFile(reply.value.data)
}

function parseTemplateEntry(name: string, raw: string) {
  const lower = name.toLowerCase()
  if (lower === 'config.yml' || lower === 'config.yaml') {
    return { kind: 'config' as const, config: parseGithubTemplateConfig(raw) }
  }
  if (lower.endsWith('.yml') || lower.endsWith('.yaml')) {
    return { kind: 'template' as const, template: parseGithubYamlFormTemplate(name, raw) }
  }
  if (lower.endsWith('.md') || lower.endsWith('.markdown')) {
    return { kind: 'template' as const, template: parseGithubMarkdownTemplate(name, raw) }
  }
  return null
}

export async function readGithubIssueTemplates(
  session: GithubSession,
  target: IssueRepositoryTarget,
) {
  const dirReply = await session.rest({
    path: `${repoPath(githubRepoOf(target))}/contents/.github/ISSUE_TEMPLATE`,
    schema: Schema.Array(ContentEntrySchema),
  })
  if (!dirReply.ok) {
    if (dirReply.code !== 'not-found') return dirReply
    const legacy = await readRepoFileText(session, target, '.github/ISSUE_TEMPLATE.md')
    if (legacy === null) {
      return ok({ templates: [], blankIssuesEnabled: true, contactLinks: [] })
    }
    return ok({
      templates: [parseGithubMarkdownTemplate('ISSUE_TEMPLATE.md', legacy)],
      blankIssuesEnabled: true,
      contactLinks: [],
    })
  }
  const files = dirReply.value.data.filter((entry) => entry.type === 'file').slice(0, MAX_TEMPLATES)
  const entries = await Promise.all(
    files.map(async (entry) => ({
      name: entry.name,
      raw: await readRepoFileText(session, target, entry.path),
    })),
  )
  let blankIssuesEnabled = true
  let contactLinks: IssueTemplatesResult['contactLinks'] = []
  const templates: IssueTemplate[] = []
  for (const entry of entries) {
    if (entry.raw === null) continue
    const parsed = parseTemplateEntry(entry.name, entry.raw)
    if (parsed === null) continue
    if (parsed.kind === 'config') {
      blankIssuesEnabled = parsed.config.blankIssuesEnabled
      contactLinks = parsed.config.contactLinks
      continue
    }
    templates.push(parsed.template)
  }
  return ok({ templates, blankIssuesEnabled, contactLinks })
}
