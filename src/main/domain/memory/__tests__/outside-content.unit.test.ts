import { describe, expect, it } from 'vitest'
import { commandReachesNetwork } from '../network-commands'
import {
  classifyToolCall,
  classifyToolResult,
  noteApprovalReason,
  noteApprovalReasonText,
} from '../outside-content'

const OWN_SESSION = 'chat-1'

function classify(toolName: string, args: unknown = {}) {
  return classifyToolCall({ toolName, args, ownSessionId: OWN_SESSION })?.kind ?? 'local'
}

describe('which tool calls bring outside content into a Run (#622 decision 15)', () => {
  it.each([
    ['read', { path: 'notes.md' }],
    ['ls', {}],
    ['grep', { pattern: 'x' }],
    ['find', {}],
    ['edit', {}],
    ['write', {}],
    ['tool_search', { query: 'web' }],
    ['openwaggle_docs', {}],
    ['visualize', {}],
    // The codemode call itself: its child calls are recorded on their own.
    ['codemode', { code: "await tools.fetch_content({ url: 'https://example.com' })" }],
    ['models.classify', {}],
    ['save_note', { text: 'Prefers metric units' }],
    ['search_notes', { query: 'tax' }],
    ['project_actions', { action: 'start', actionId: 'dev' }],
    ['waggle_invoke', {}],
    ['create_goal', {}],
    ['propose_goal_draft', {}],
  ])('counts %s as local', (toolName, args) => {
    expect(classify(toolName, args)).toBe('local')
  })

  it.each([
    ['web_search', 'web-search'],
    ['fetch_content', 'web-page'],
    ['get_search_content', 'web-page'],
    ['source_check', 'web-page'],
    ['preview_snapshot', 'browser-preview'],
    ['preview_evaluate', 'browser-preview'],
    ['visualize_preview', 'visualization-check'],
    ['mcp__github__get_issue', 'mcp'],
    ['read_mcp_resource', 'mcp'],
    ['list_mcp_resources', 'mcp'],
    ['source_control', 'source-control'],
    ['pull_request_read', 'source-control'],
    ['pull_request_list', 'source-control'],
    // OpenWaggle does not know this one, so it counts as outside.
    ['some_extension_tool', 'unknown-tool'],
  ])('counts %s as outside (%s)', (toolName, kind) => {
    expect(classify(toolName)).toBe(kind)
  })

  it.each([
    ['ls -la', 'local'],
    ['git status && git diff', 'local'],
    ['cat README.md | grep curl', 'local'],
    ['curl -s http://127.0.0.1:4000/', 'network-command'],
    ['open file:///Users/me/page.html', 'local'],
    ['echo see https://example.com', 'network-command'],
    ['cd repo && git pull', 'network-command'],
    ['git -C ../other fetch origin', 'network-command'],
    ['FOO=1 sudo wget example.com/page', 'network-command'],
    ['gh pr view 12', 'network-command'],
    ['npx some-tool', 'network-command'],
    ['pip install requests', 'network-command'],
    ['pip list', 'local'],
    ['npm test', 'local'],
    ['out=$(curl example.com)', 'network-command'],
    ['/usr/bin/curl example.com', 'network-command'],
  ])('counts bash `%s` as %s', (command, kind) => {
    expect(classify('bash', { command })).toBe(kind)
  })

  it.each([
    ['Get-ChildItem', 'local'],
    ['Invoke-WebRequest example.com', 'network-command'],
    ['iwr example.com | Select-Object Content', 'network-command'],
    ['(New-Object Net.WebClient).DownloadString($u)', 'network-command'],
    ['curl.exe example.com', 'network-command'],
  ])('counts PowerShell `%s` as %s', (command, kind) => {
    expect(classify('powershell', { command })).toBe(kind)
  })

  it('counts a shell call whose command it cannot read as outside', () => {
    expect(classify('bash', { cmd: 'ls' })).toBe('unknown-tool')
  })

  it.each([
    [{ action: 'list' }, 'local'],
    [{ action: 'status', sessionId: 'worker-1' }, 'local'],
    [{ action: 'search', query: 'trip' }, 'local'],
    [{ action: 'spawn', objective: 'x' }, 'local'],
    [{ action: 'items', sessionId: OWN_SESSION }, 'local'],
    [{ action: 'items', sessionId: 'worker-1' }, 'session-transcript'],
    [{ action: 'turns', sessionId: 'worker-1' }, 'session-transcript'],
    [{ action: 'read', sessionId: 'worker-1' }, 'session-transcript'],
    [{ action: 'export', sessionId: 'worker-1' }, 'session-transcript'],
    [{ action: 'exports_read', exportId: 'e-1' }, 'session-transcript'],
    [{ action: 'delegations_read', delegationId: 'd-1' }, 'worker-result'],
  ])('counts hive %j as %s', (args, kind) => {
    expect(classify('hive', args)).toBe(kind)
  })
})

/** A `hive search` result in the shape slice 8 gives it: Host details and the JSON text. */
function searchResult(sessions: readonly unknown[]) {
  const details = { outcome: { operation: 'search', sessions } }
  return { content: [{ type: 'text', text: JSON.stringify(details) }], details }
}

const transcriptMatch = {
  sessionId: 'earlier-chat',
  title: 'Plan the trip',
  discoveryEvidence: {
    snippet: 'We booked the Lisbon flight for Tuesday morning.',
    transcriptMatch: { nodeId: 'n-1', runId: 'r-1', createdOrder: 4 },
  },
}

describe('which hive search results bring outside content into a Run', () => {
  function classifyResult(result: unknown, args: unknown = { action: 'search', query: 'Lisbon' }) {
    return (
      classifyToolResult({ toolName: 'hive', args, result, ownSessionId: OWN_SESSION })?.kind ??
      'local'
    )
  }

  it.each([
    ['no matches', searchResult([])],
    ['title-only matches', searchResult([{ sessionId: 'earlier-chat', title: 'Lisbon trip' }])],
    [
      'a match without a transcript message',
      searchResult([{ sessionId: 'x', discoveryEvidence: { snippet: 'Lisbon trip' } }]),
    ],
    ['a match in its own Session', searchResult([{ ...transcriptMatch, sessionId: OWN_SESSION }])],
  ])('counts a search with %s as local', (_case, result) => {
    expect(classifyResult(result)).toBe('local')
  })

  it.each([
    ['as the tool returned it', searchResult([transcriptMatch])],
    ['as only the text the model read', searchResult([transcriptMatch]).content],
    ['as codemode passed on its text', JSON.stringify({ sessions: [transcriptMatch] })],
  ])('counts a search that quoted another transcript %s as outside', (_case, result) => {
    expect(classifyResult(result)).toBe('session-transcript')
  })

  it('judges only hive search by its result', () => {
    expect(classifyResult(searchResult([transcriptMatch]), { action: 'list' })).toBe('local')
    expect(
      classifyToolResult({
        toolName: 'read',
        args: {},
        result: searchResult([transcriptMatch]),
        ownSessionId: OWN_SESSION,
      }),
    ).toBeNull()
  })
})

describe('commandReachesNetwork', () => {
  it('ignores a network program named inside another word or as an argument', () => {
    expect(commandReachesNetwork('echo curling && cat wget.txt')).toBe(false)
  })
})

describe('why a note mutation waits for the user', () => {
  const page = { kind: 'web-page', toolName: 'fetch_content' } as const

  it.each([
    [{ outside: null, askEverySave: false }, null],
    [{ outside: null, askEverySave: true }, 'You asked to approve every save.'],
    [{ outside: page, askEverySave: false }, 'This turn read a web page, so a save needs your OK.'],
    // The outside content says more than the setting does.
    [{ outside: page, askEverySave: true }, 'This turn read a web page, so a save needs your OK.'],
    [
      {
        outside: { kind: 'visualization-check', toolName: 'visualize_preview' },
        askEverySave: false,
      },
      'This turn checked a visualization, so a save needs your OK.',
    ],
    [
      { outside: { kind: 'unknown-tool', toolName: 'some_tool' }, askEverySave: false },
      'This turn used a tool OpenWaggle does not know (some_tool), so a save needs your OK.',
    ],
  ] as const)('%j gives %j', (input, text) => {
    const reason = noteApprovalReason(input)
    expect(reason === null ? null : noteApprovalReasonText(reason)).toBe(text)
  })
})
