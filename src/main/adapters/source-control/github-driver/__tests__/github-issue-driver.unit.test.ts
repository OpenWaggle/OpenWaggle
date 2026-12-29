import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'
import type { GithubSession } from '../github-driver-context'
import {
  readGithubHostIssues,
  readGithubIssueComments,
  readGithubIssueDetail,
  readGithubRepoIssues,
} from '../github-issue-driver-reads'
import {
  createGithubIssue,
  readGithubIssueTemplates,
  setGithubIssueState,
} from '../github-issue-driver-writes'
import {
  parseGithubMarkdownTemplate,
  parseGithubTemplateConfig,
  parseGithubYamlFormTemplate,
} from '../github-issue-templates'

const TARGET = {
  tracker: 'github',
  host: 'github.com',
  owner: 'acme',
  repository: 'widgets',
  number: 42,
} as const

function fakeSession(overrides: {
  readonly query?: (req: { readonly name: string }) => Promise<unknown>
  readonly rest?: (req: { readonly path: string }) => Promise<unknown>
}) {
  return fromPartial<GithubSession>({
    host: 'github.com',
    credential: {
      host: 'github.com',
      account: 'mona',
    },
    query:
      overrides.query ?? vi.fn(async () => ({ ok: false, code: 'unknown', message: 'unused' })),
    rest: overrides.rest ?? vi.fn(async () => ({ ok: false, code: 'unknown', message: 'unused' })),
    mutate: vi.fn(async () => ({ ok: false, code: 'unknown', message: 'unused' })),
  })
}

describe('GitHub issue templates parsing', () => {
  it('parses YAML issue form templates with all field types', () => {
    const yaml = `name: Bug Report
description: File a bug report
title: "[Bug]: "
labels: ["bug", "triage"]
assignees:
  - mona
body:
  - type: markdown
    attributes:
      value: |
        Thanks for filing a bug.
  - type: input
    id: version
    attributes:
      label: Version
      placeholder: 1.0.0
    validations:
      required: true
  - type: textarea
    id: repro
    attributes:
      label: Steps
      render: bash
    validations:
      required: false
  - type: dropdown
    id: os
    attributes:
      label: OS
      default: 1
      options:
        - macOS
        - Linux
    validations:
      required: true
  - type: checkboxes
    id: terms
    attributes:
      label: Checks
      options:
        - label: Searched existing issues
          required: true`

    const parsed = parseGithubYamlFormTemplate('bug_report.yml', yaml)
    expect(parsed.kind).toBe('form')
    expect(parsed.name).toBe('Bug Report')
    expect(parsed.labels).toEqual(['bug', 'triage'])
    expect(parsed.assignees).toEqual(['mona'])
    expect(parsed.fields).toEqual([
      { kind: 'markdown', value: 'Thanks for filing a bug.' },
      { kind: 'input', id: 'version', label: 'Version', placeholder: '1.0.0', required: true },
      { kind: 'textarea', id: 'repro', label: 'Steps', render: 'bash', required: false },
      {
        kind: 'dropdown',
        id: 'os',
        label: 'OS',
        options: ['macOS', 'Linux'],
        defaultIndex: 1,
        multiple: false,
        required: true,
      },
      {
        kind: 'checkboxes',
        id: 'terms',
        label: 'Checks',
        options: [{ label: 'Searched existing issues', required: true }],
      },
    ])
  })

  it('parses Markdown templates with frontmatter and config.yml contact links', () => {
    const md = `---\nname: Feature request\nabout: Suggest an idea\ntitle: "feat: "\nlabels: enhancement, ui\n---\n\nDescribe the feature.`
    const parsed = parseGithubMarkdownTemplate('feature.md', md)
    expect(parsed).toMatchObject({
      kind: 'markdown',
      name: 'Feature request',
      description: 'Suggest an idea',
      title: 'feat: ',
      labels: ['enhancement', 'ui'],
      body: 'Describe the feature.',
    })

    const cfg = parseGithubTemplateConfig(
      'blank_issues_enabled: false\ncontact_links:\n  - name: Discussions\n    url: https://github.com/acme/widgets/discussions\n    about: Ask questions here\n  - name: Script\n    url: javascript:alert(1)\n  - name: Local\n    url: file:///etc/passwd\n  - name: Http\n    url: http://example.com/forum',
    )
    expect(cfg).toEqual({
      blankIssuesEnabled: false,
      contactLinks: [
        {
          name: 'Discussions',
          url: 'https://github.com/acme/widgets/discussions',
          about: 'Ask questions here',
        },
      ],
    })
  })
})

describe('GitHub issue driver reads and writes', () => {
  const sampleNode = {
    number: 42,
    url: 'https://github.com/acme/widgets/issues/42',
    title: 'Fix widget alignment',
    state: 'OPEN',
    stateReason: null,
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-02T00:00:00Z',
    closedAt: null,
    author: { login: 'mona', name: 'Mona', avatarUrl: null },
    assignees: { nodes: [{ login: 'mona', name: 'Mona', avatarUrl: null }] },
    labels: { nodes: [{ name: 'bug', color: 'ff0000', description: 'Bug' }] },
    comments: { totalCount: 1 },
  }

  it('maps repo issues, host search issues, detail, and comments', async () => {
    const session = fakeSession({
      query: vi.fn(async ({ name }) => {
        if (name === 'RepositoryIssues') {
          return {
            ok: true as const,
            value: {
              repository: {
                issues: {
                  pageInfo: { hasNextPage: true, endCursor: 'cursor-1' },
                  nodes: [sampleNode],
                },
              },
            },
          }
        }
        if (name === 'SearchIssues') {
          return {
            ok: true as const,
            value: {
              search: {
                pageInfo: { hasNextPage: false, endCursor: null },
                nodes: [{ ...sampleNode, repository: { nameWithOwner: 'acme/widgets' } }],
              },
            },
          }
        }
        if (name === 'IssueDetail') {
          return {
            ok: true as const,
            value: {
              repository: {
                issue: {
                  ...sampleNode,
                  body: 'Full body',
                  locked: false,
                  reactionGroups: [
                    { content: 'THUMBS_UP', viewerHasReacted: true, reactors: { totalCount: 3 } },
                  ],
                },
              },
            },
          }
        }
        return {
          ok: true as const,
          value: {
            repository: {
              issue: {
                comments: {
                  totalCount: 1,
                  pageInfo: { hasNextPage: false, endCursor: null },
                  nodes: [
                    {
                      id: 'IC_1',
                      body: 'First comment',
                      createdAt: '2026-12-02T01:00:00Z',
                      updatedAt: '2026-12-02T01:00:00Z',
                      url: 'https://github.com/acme/widgets/issues/42#issuecomment-1',
                      viewerCanUpdate: true,
                      author: { login: 'mona', name: 'Mona', avatarUrl: null },
                      reactionGroups: [],
                    },
                  ],
                },
              },
            },
          },
        }
      }),
    })

    const list = await readGithubRepoIssues(session, { target: TARGET, state: 'open', limit: 20 })
    expect(list.ok && list.value.items[0]?.number).toBe(42)
    expect(list.ok && list.value.nextCursor).toBe('cursor-1')

    const hostList = await readGithubHostIssues(session, {
      target: { tracker: 'github', host: 'github.com' },
      involvement: 'assigned',
      state: 'open',
      limit: 20,
    })
    expect(hostList.ok && hostList.value.items[0]?.repository).toBe('acme/widgets')

    const detail = await readGithubIssueDetail(session, TARGET)
    expect(detail.ok && detail.value.reactions[0]).toEqual({
      content: 'thumbs-up',
      count: 3,
      viewerHasReacted: true,
    })

    const comments = await readGithubIssueComments(session, TARGET, null)
    expect(comments.ok && comments.value.items[0]?.body).toBe('First comment')
  })

  it('creates issues, sets closed stateReason, and reads legacy templates', async () => {
    const rest = vi.fn(async ({ path }) => {
      if (path.endsWith('/contents/.github/ISSUE_TEMPLATE')) {
        return { ok: false as const, code: 'not-found' as const, message: 'missing' }
      }
      if (path.endsWith('/contents/.github/ISSUE_TEMPLATE.md')) {
        return {
          ok: true as const,
          value: {
            data: {
              encoding: 'base64',
              content: Buffer.from('Legacy template body').toString('base64'),
            },
          },
        }
      }
      return {
        ok: true as const,
        value: {
          data: {
            number: 43,
            html_url: 'https://github.com/acme/widgets/issues/43',
            title: 'New issue',
            body: 'Body text',
            state: 'closed',
            state_reason: 'not_planned',
            user: { login: 'mona', name: 'Mona', avatar_url: null },
            assignees: [],
            labels: [{ name: 'bug', color: 'ff0000', description: null }],
            comments: 0,
            locked: false,
            created_at: '2026-12-02T00:00:00Z',
            updated_at: '2026-12-02T00:00:00Z',
            closed_at: '2026-12-03T00:00:00Z',
          },
        },
      }
    })
    const session = fakeSession({ rest })

    const created = await createGithubIssue(session, TARGET, { title: 'New issue' })
    expect(created.ok && created.value.number).toBe(43)

    const closed = await setGithubIssueState(session, TARGET, {
      state: 'closed',
      stateReason: 'not-planned',
    })
    expect(closed.ok && closed.value?.stateReason).toBe('not-planned')

    const templates = await readGithubIssueTemplates(session, TARGET)
    expect(templates.ok && templates.value.templates[0]?.body).toBe('Legacy template body')
  })
})
