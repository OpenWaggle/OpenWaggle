import type { ExtensionAPI } from '@earendil-works/pi-coding-agent'
import {
  DEFAULT_CONFIG,
  fetchIssueSummary,
  type IssueSummary,
  normalizeConfig,
} from '../../src/github-api.ts'

const TOOL_NAME = 'openwaggle.github.listIssues'
const TOOL_PARAMETERS = {
  type: 'object',
  properties: {
    owner: { type: 'string', description: 'GitHub repository owner.' },
    repo: { type: 'string', description: 'GitHub repository name.' },
    labels: {
      type: 'array',
      items: { type: 'string' },
      description: 'Labels to track in UI.',
    },
  },
  additionalProperties: false,
}
const SUMMARY_ROW_LIMIT = 5

/** The tool's arguments; `normalizeConfig` checks each value it reads. */
interface ToolInput {
  readonly owner?: unknown
  readonly repo?: unknown
  readonly labels?: unknown
}

function isToolInput(value: unknown): value is ToolInput {
  return typeof value === 'object' && value !== null
}

function summaryText(summary: IssueSummary) {
  const issueRows = summary.issues
    .slice(0, SUMMARY_ROW_LIMIT)
    .map((issue) => `#${String(issue.number)} ${issue.title}`)
    .join('\n')
  const header = `${summary.repository}: ${String(summary.open)} open, ${String(summary.ready)} ready-for-agent, ${String(summary.stale)} stale`
  return issueRows.length > 0 ? `${header}\n${issueRows}` : header
}

export default function registerGithubIssuesTool(pi: ExtensionAPI) {
  pi.registerTool({
    name: TOOL_NAME,
    label: 'List GitHub issues',
    description: 'Fetch open GitHub issues for a repository and return counts plus recent rows.',
    promptSnippet: `${TOOL_NAME}: list open GitHub issues for a repository.`,
    parameters: TOOL_PARAMETERS,
    async execute(_toolCallId, params: unknown) {
      const input = isToolInput(params) ? params : {}
      const summary = await fetchIssueSummary(
        normalizeConfig({
          owner: input.owner ?? DEFAULT_CONFIG.owner,
          repo: input.repo ?? DEFAULT_CONFIG.repo,
          labels: input.labels ?? DEFAULT_CONFIG.labels,
        }),
      )

      return {
        content: [{ type: 'text', text: summaryText(summary) }],
        details: summary,
      }
    },
  })
}
