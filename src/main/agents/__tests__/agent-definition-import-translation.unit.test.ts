import type { AgentDefinitionImportSource } from '@shared/types/agent-definition'
import { describe, expect, it } from 'vitest'
import { mapCodexAgent } from '../agent-definition-codex-import'
import { mapForeignMarkdownAgent } from '../agent-definition-foreign-markdown'
import { importPlanReview } from '../agent-definition-import-review'
import type { AgentDefinitionSemanticCatalog } from '../agent-definition-semantic-validation'

const CATALOG = {
  models: ['anthropic/claude-sonnet-5-5'],
  tools: [
    'read',
    'bash',
    'powershell',
    'edit',
    'write',
    'grep',
    'find',
    'ls',
    'hive',
    'codemode',
    'tool_search',
    'web_search',
    'fetch_content',
  ],
  mcpServers: ['github'],
} satisfies AgentDefinitionSemanticCatalog

type MarkdownTool = Exclude<AgentDefinitionImportSource, 'openwaggle' | 'codex'>

function translate(
  sourceTool: MarkdownTool,
  frontmatter: string,
  catalog: AgentDefinitionSemanticCatalog = CATALOG,
) {
  const mapping = mapForeignMarkdownAgent({
    sourceTool,
    sourcePath: `/home/me/agents/reviewer.md`,
    markdown: `---\nname: reviewer\ndescription: Reviews changes\n${frontmatter}\n---\nReview the change.\n`,
    catalog,
  })
  const review = importPlanReview({
    status: 'ready',
    fields: mapping.fields,
    diagnostics: mapping.diagnostics,
  })
  return { document: mapping.document, fields: mapping.fields, ...review }
}

describe('translating another tool’s tool names', () => {
  it.each([
    [
      'claude-code',
      'tools: Read, Edit, MultiEdit, Write, Bash, Grep, Glob, LS',
      ['read', 'edit', 'write', 'bash', 'grep', 'find', 'ls'],
    ],
    [
      'claude-code',
      'tools: [WebSearch, WebFetch, Task, TodoWrite]',
      ['web_search', 'fetch_content', 'hive'],
    ],
    ['claude-code', 'tools: [Read, mcp__github__get_issue]', ['read', 'mcp__github__get_issue']],
    [
      'gemini-cli',
      'tools: [read_file, grep_search, glob, list_directory, replace, write_file, run_shell_command, google_web_search, web_fetch, write_todos]',
      [
        'read',
        'grep',
        'find',
        'ls',
        'edit',
        'write',
        'bash',
        'powershell',
        'web_search',
        'fetch_content',
      ],
    ],
    [
      'github-copilot',
      'tools: ["read", "edit", "search", "execute", "web", "agent", "github/get_issue"]',
      [
        'read',
        'ls',
        'edit',
        'write',
        'grep',
        'find',
        'bash',
        'powershell',
        'web_search',
        'fetch_content',
        'hive',
        'mcp__github__get_issue',
      ],
    ],
    ['claude-code', 'tools: []', []],
  ] as const)('%s %s', (sourceTool, frontmatter, tools) => {
    const result = translate(sourceTool, frontmatter)
    expect(result.document?.tools).toEqual(tools)
    expect(result.fields).toContainEqual(
      expect.objectContaining({ sourceField: 'tools', disposition: 'mapped' }),
    )
    expect(result.needsReview).toBe(false)
  })

  it.each([
    ['claude-code', 'tools: "*"'],
    ['gemini-cli', 'tools: ["*"]'],
    ['cursor', 'readonly: false'],
  ] as const)('%s %s keeps every tool the caller has', (sourceTool, frontmatter) => {
    expect(translate(sourceTool, frontmatter).document?.tools).toBeUndefined()
  })
})

describe('an import never allows more than its source', () => {
  it.each([
    // A tool OpenWaggle lacks is left out, never replaced by a wider one.
    ['claude-code', 'tools: [Read, NotebookEdit]', ['read'], 'NotebookEdit'],
    // A specifier limits the tool; the whole tool would be wider, so it is left out.
    ['claude-code', 'tools: [Read, "Bash(git status:*)"]', ['read'], 'Bash(git status:*)'],
    // An MCP server OpenWaggle has not configured.
    ['claude-code', 'tools: [Read, mcp__linear__list_issues]', ['read'], 'linear'],
    // Gemini CLI's MCP wildcards name no server OpenWaggle can check.
    ['gemini-cli', 'tools: [read_file, mcp_*]', ['read'], 'mcp_*'],
  ] as const)('%s %s', (sourceTool, frontmatter, tools, reason) => {
    const result = translate(sourceTool, frontmatter)
    expect(result.document?.tools).toEqual(tools)
    expect(result.needsReview).toBe(true)
    expect(result.reviewReasons.join(' ')).toContain(reason)
  })

  it('subtracts disallowedTools from the allowlist, the whole tool even with a specifier', () => {
    const result = translate(
      'claude-code',
      'tools: [Read, Grep, Bash]\ndisallowedTools: ["Bash(git push *)"]',
    )
    expect(result.document?.tools).toEqual(['read', 'grep'])
    expect(result.needsReview).toBe(false)
  })

  it('turns a deny list with no allowlist into the tools available now, for review', () => {
    const result = translate('claude-code', 'disallowedTools: [Write, Edit, Bash]')
    expect(result.document?.tools).toEqual([
      'read',
      'powershell',
      'grep',
      'find',
      'ls',
      'hive',
      'codemode',
      'tool_search',
      'web_search',
      'fetch_content',
    ])
    expect(result.fields).toContainEqual(
      expect.objectContaining({ sourceField: '$tools', disposition: 'incompatible' }),
    )
    expect(result.needsReview).toBe(true)
  })

  it('without a tool catalog, subtracts from the built-in tools only', () => {
    const result = translate('claude-code', 'disallowedTools: [Bash, PowerShell]', {})
    expect(result.document?.tools).toEqual(['read', 'edit', 'write', 'grep', 'find', 'ls', 'hive'])
  })

  it.each([
    ['cursor', 'readonly: true'],
    ['claude-code', 'permissionMode: plan'],
  ] as const)('%s %s keeps only reading and searching', (sourceTool, frontmatter) => {
    const result = translate(sourceTool, frontmatter)
    expect(result.document?.tools).toEqual(['read', 'grep', 'find', 'ls'])
    expect(result.needsReview).toBe(true)
  })

  it('never carries a wider foreign permission mode', () => {
    const result = translate('claude-code', 'permissionMode: bypassPermissions')
    expect(result.document?.tools).toBeUndefined()
    expect(result.document?.authorizationMode).toBeUndefined()
    expect(result.needsReview).toBe(true)
  })

  it.each([
    [
      'V1 tool map',
      'tools:\n  write: false\n  bash: false\n  read: true',
      [
        'read',
        'edit',
        'grep',
        'find',
        'ls',
        'hive',
        'codemode',
        'tool_search',
        'web_search',
        'fetch_content',
      ],
      undefined,
    ],
    [
      'V2 deny rules',
      'permissions:\n  - { action: edit, resource: "*", effect: deny }\n  - { action: read, resource: "src/**", effect: allow }',
      [
        'read',
        'bash',
        'powershell',
        'grep',
        'find',
        'ls',
        'hive',
        'codemode',
        'tool_search',
        'web_search',
        'fetch_content',
      ],
      undefined,
    ],
    [
      'V1 ask rule',
      'permission:\n  bash:\n    "git *": allow\n    "*": ask',
      undefined,
      'ask-for-approval',
    ],
    [
      'a deny-all rule',
      'permissions:\n  - { action: "*", resource: "*", effect: deny }',
      [],
      undefined,
    ],
    ['an unreadable rule', 'permissions:\n  - deny everything', [], undefined],
  ] as const)(
    'reads OpenCode’s %s restrictively',
    (_label, frontmatter, tools, authorizationMode) => {
      const result = translate('opencode', frontmatter)
      expect(result.document?.tools).toEqual(tools)
      expect(result.document?.authorizationMode).toBe(authorizationMode)
      expect(result.needsReview).toBe(true)
    },
  )

  it('removes the shell for a Codex agent that turns its shell tool off', async () => {
    const mapping = await mapCodexAgent(
      { sourcePath: '/home/me/.codex/agents/explorer.toml', catalog: CATALOG },
      'name = "pr_explorer"\ndescription = "Explores"\ndeveloper_instructions = "Explore."\nsandbox_mode = "read-only"\n[features]\nshell_tool = false\n',
    )
    expect(mapping.document).toMatchObject({
      name: 'pr_explorer',
      tools: expect.not.arrayContaining(['bash', 'powershell']),
    })
    expect(mapping.document?.tools).toContain('read')
    const review = importPlanReview({ status: 'ready', fields: mapping.fields, diagnostics: [] })
    // The read-only sandbox and the shell-less list of today's tools both need review.
    expect(review.reviewReasons).toEqual([
      expect.stringMatching(/^sandbox_mode: /),
      expect.stringMatching(/^\$tools: /),
    ])
  })

  it('keeps a read-only Codex sandbox read-only, and leaves a writable one alone', async () => {
    const explorer = await mapCodexAgent(
      { sourcePath: '/home/me/.codex/agents/explorer.toml', catalog: CATALOG },
      'name = "explorer"\ndescription = "Explores"\ndeveloper_instructions = "Explore."\nsandbox_mode = "read-only"\n',
    )
    expect(explorer.document?.tools).toEqual(['read', 'grep', 'find', 'ls'])
    // The sandbox says what it keeps; no note about a list cut from today's tools.
    expect(
      importPlanReview({ status: 'ready', fields: explorer.fields, diagnostics: [] }).reviewReasons,
    ).toEqual([expect.stringMatching(/^sandbox_mode: Read-only sandbox/)])

    const unknown = await mapCodexAgent(
      { sourcePath: '/home/me/.codex/agents/odd.toml', catalog: CATALOG },
      'name = "odd"\ndescription = "Odd"\ndeveloper_instructions = "Look."\nsandbox_mode = "Read-Only"\n',
    )
    expect(unknown.document?.tools).toEqual(['read', 'grep', 'find', 'ls'])

    const writer = await mapCodexAgent(
      { sourcePath: '/home/me/.codex/agents/writer.toml', catalog: CATALOG },
      'name = "writer"\ndescription = "Writes"\ndeveloper_instructions = "Write."\nsandbox_mode = "workspace-write"\n',
    )
    expect(writer.document?.tools).toBeUndefined()
    expect(writer.fields).toContainEqual(
      expect.objectContaining({ sourceField: 'sandbox_mode', disposition: 'mapped' }),
    )
  })
})

describe('the review signal', () => {
  it('ignores fields only the source tool’s UI uses', () => {
    const result = translate('claude-code', 'color: blue\ntools: [Read]')
    expect(result.fields).toContainEqual(
      expect.objectContaining({ sourceField: 'color', disposition: 'dropped' }),
    )
    expect(result).toMatchObject({ needsReview: false, reviewReasons: [] })
  })

  it.each([
    ['skills: [code-review]', 'skills'],
    ['mcpServers: [slack]', 'mcpServers'],
    ['hooks: {}', 'hooks'],
    ['maxTurns: 5', 'maxTurns'],
  ])('needs review when %s is dropped', (frontmatter, field) => {
    const result = translate('claude-code', frontmatter)
    expect(result.needsReview).toBe(true)
    expect(result.reviewReasons[0]).toMatch(new RegExp(`^${field}: `))
    expect(result.document?.skills).toBeUndefined()
    expect(result.document?.mcpServers).toBeUndefined()
  })

  it.each([
    ['blocked', ['Unknown tool reference "x".']],
    ['conflict', []],
  ] as const)('needs review for a %s plan', (status, diagnostics) => {
    expect(importPlanReview({ status, fields: [], diagnostics }).needsReview).toBe(true)
  })
})
