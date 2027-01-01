import type { JsonObject } from '@shared/types/json'
import { describe, expect, it } from 'vitest'
import { openWaggleToolLabel } from '../tool-labels'

function labelOf(name: string, args: JsonObject = {}) {
  const label = openWaggleToolLabel(name, args)
  if (!label) throw new Error(`No label for ${name}`)
  return label
}

describe('openWaggleToolLabel', () => {
  it('names an MCP tool by its server', () => {
    expect(labelOf('mcp__datadog__analyze_datadog_logs')).toEqual({
      running: 'Datadog › analyze_datadog_logs...',
      done: 'Datadog › analyze_datadog_logs',
      requested: 'Requested Datadog › analyze_datadog_logs',
    })
    expect(labelOf('read_mcp_resource', { uri: 'figma://file/abc' }).done).toBe(
      'Read MCP resource figma://file/abc',
    )
    expect(labelOf('tool_search', { query: 'logs' }).done).toBe('Searched tools · logs')
  })

  it('describes browser preview actions', () => {
    expect(labelOf('preview_navigate', { url: 'localhost:5173' }).done).toBe(
      'Navigated to localhost:5173',
    )
    expect(
      labelOf('preview_navigate', { target: { kind: 'environment-port', port: 5173, path: '/a' } })
        .done,
    ).toBe('Navigated to port 5173/a')
    expect(
      labelOf('preview_navigate', { target: { kind: 'environment-port', port: 5173, path: 'a' } })
        .done,
    ).toBe('Navigated to port 5173/a')
    expect(labelOf('preview_navigate').done).toBe('Navigated browser preview')
    expect(labelOf('preview_click', { locator: 'role=button[name="Save"]' }).done).toBe(
      'Clicked role=button[name="Save"]',
    )
    expect(labelOf('preview_click', { x: 10, y: 20 }).done).toBe('Clicked (10, 20)')
    expect(labelOf('preview_press', { key: 'K', modifiers: ['Meta'] }).done).toBe('Pressed Meta+K')
    expect(labelOf('preview_resize', { mode: 'freeform', width: 800, height: 600 }).done).toBe(
      'Resized preview · 800×600',
    )
    expect(labelOf('preview_snapshot').running).toBe('Taking page snapshot...')
    expect(labelOf('preview_snapshot').requested).toBe('Requested browser preview')
  })

  it('describes project actions, source control, goals and Waggle', () => {
    expect(labelOf('project_actions', { action: 'start', actionId: 'dev' }).done).toBe(
      'Started project action · dev',
    )
    expect(labelOf('project_actions', { action: 'later' }).done).toBe('Project actions · later')
    expect(labelOf('source_control', { action: 'status' }).done).toBe('Checked source control')
    expect(labelOf('get_goal').done).toBe('Read goal')
    expect(labelOf('update_goal').running).toBe('Updating goal...')
    expect(labelOf('update_goal_task').done).toBe('Updated goal task')
    expect(labelOf('waggle_invoke', { preset: 'code-review' }).done).toBe(
      'Handed off to Waggle · code-review',
    )
    expect(labelOf('waggle_agree', { reason: 'Plan holds.' }).done).toBe(
      'Agreed with the other agent · Plan holds.',
    )
    expect(labelOf('waggle_agree').done).toBe('Agreed with the other agent')
  })

  it('names the pull request a pull_request tool acts on, and what it does', () => {
    expect(labelOf('pull_request_read', { number: 12 }).done).toBe('Read pull request · #12')
    expect(
      labelOf('pull_request_merge', { url: 'https://github.com/acme/app/pull/7' }).running,
    ).toBe('Merging pull request · #7...')
    expect(labelOf('pull_request_watch', { number: 12 }).done).toBe(
      'Started pull request watch · #12',
    )
    expect(labelOf('pull_request_checks', { action: 'rerun' }).done).toBe('Re-ran checks')
    expect(labelOf('pull_request_review', { verdict: 'approve', number: 3 }).done).toBe(
      'Approved pull request · #3',
    )
    expect(labelOf('pull_request_list', { involving: 'review-requested' }).done).toBe(
      'Listed pull requests · review-requested',
    )
  })

  // Fails against the fixed "pull request" and `#` of tool-labels-pull-requests.ts.
  it('says "merge request" and `!` for a call that names a GitLab address', () => {
    const url = 'https://gitlab.com/acme/app/-/merge_requests/212'
    expect(labelOf('pull_request_read', { url }).done).toBe('Read merge request · !212')
    expect(labelOf('pull_request_merge', { url }).running).toBe('Merging merge request · !212...')
    expect(labelOf('pull_request_review', { verdict: 'approve', url }).requested).toBe(
      'Requested merge request review · !212',
    )
    expect(labelOf('pull_request_watch', { action: 'stop', url, number: 212 }).done).toBe(
      'Stopped merge request watch · !212',
    )
    expect(
      labelOf('pull_request_read', { url: 'https://source.tanstack.com/@acme/app/pull/7' }).done,
    ).toBe('Read pull request · #7')
  })

  // Failed against wordsOf in tool-labels-pull-requests.ts, which read the call's address only, and
  // against openWaggleToolLabel, which gave the pull request builders no result.
  it("takes a call by number's words from the provider its result names", () => {
    const gitlab = { request: 'acme/app!212', provider: 'gitlab' }
    const read = openWaggleToolLabel('pull_request_read', { number: 212 }, null, gitlab)
    expect(read?.done).toBe('Read merge request · !212')
    const checks = openWaggleToolLabel('pull_request_checks', { number: 212 }, null, gitlab)
    expect(checks?.done).toBe('Read checks · !212')
    const merge = openWaggleToolLabel('pull_request_merge', { number: 212 }, null, gitlab)
    expect(merge?.done).toBe('Merged merge request · !212')
    const watch = { action: 'start', number: 212 }
    expect(openWaggleToolLabel('pull_request_watch', watch, null, gitlab)?.done).toBe(
      'Started merge request watch · !212',
    )
    const source = { request: 'acme/app#7', provider: 'tanstack-source' }
    expect(openWaggleToolLabel('pull_request_read', { number: 7 }, null, source)?.done).toBe(
      'Read pull request · #7',
    )
  })

  // Failed against pull_request_list and pull_request_create in tool-labels-pull-requests.ts, which
  // wrote "pull request" whatever their result's provider said.
  it("names a GitLab list, create, check logs and watch list by their result's provider", () => {
    const gitlab = { provider: 'gitlab' }
    const list = openWaggleToolLabel('pull_request_list', { involving: 'mine' }, null, gitlab)
    expect(list?.done).toBe('Listed merge requests · mine')
    const create = openWaggleToolLabel('pull_request_create', { title: 'Fix' }, null, gitlab)
    expect(create?.done).toBe('Opened merge request · Fix')
    const logs = { action: 'logs', number: 2 }
    expect(openWaggleToolLabel('pull_request_checks', logs, null, gitlab)?.done).toBe(
      'Read check logs · !2',
    )
    const watches = { action: 'list' }
    expect(openWaggleToolLabel('pull_request_watch', watches, null, gitlab)?.done).toBe(
      'Listed merge request watches',
    )
  })

  it('labels a read-only template inspection as a read, not an opened request', () => {
    const inspect = { inspectTemplates: true }
    expect(openWaggleToolLabel('pull_request_create', inspect, null, null)?.running).toBe(
      'Reading pull request templates...',
    )
    const done = openWaggleToolLabel('pull_request_create', inspect, null, { provider: 'gitlab' })
    expect(done?.done).toBe('Read merge request templates')
  })

  it('keeps "pull request" for those four in a result with no provider, as old transcripts have', () => {
    const old = { created: { number: 2 } }
    expect(openWaggleToolLabel('pull_request_list', {}, null, old)?.done).toBe(
      'Listed pull requests',
    )
    expect(openWaggleToolLabel('pull_request_create', { title: 'Fix' }, null, old)?.done).toBe(
      'Opened pull request · Fix',
    )
    expect(
      openWaggleToolLabel('pull_request_checks', { action: 'logs', number: 2 }, null, old)?.done,
    ).toBe('Read check logs · #2')
    expect(openWaggleToolLabel('pull_request_watch', { action: 'list' }, null, old)?.done).toBe(
      'Listed pull request watches',
    )
  })

  it('keeps the words of the call while its result names no provider', () => {
    const url = 'https://gitlab.com/acme/app/-/merge_requests/212'
    const truncated = { truncated: { bytes: 900_000 } }
    expect(openWaggleToolLabel('pull_request_read', { url }, null, truncated)?.done).toBe(
      'Read merge request · !212',
    )
    expect(openWaggleToolLabel('pull_request_read', { number: 3 }, null, 'text')?.done).toBe(
      'Read pull request · #3',
    )
  })

  it('describes OpenWaggle docs lookups by query or topic', () => {
    expect(labelOf('openwaggle_docs', { action: 'search', query: 'hives' }).done).toBe(
      'Searched OpenWaggle docs · hives',
    )
    expect(
      labelOf('openwaggle_docs', {
        action: 'read',
        topic: 'openwaggle:using-openwaggle/hives-and-sessions',
      }).running,
    ).toBe('Reading OpenWaggle docs · openwaggle:using-openwaggle/hives-and-sessions...')
    expect(labelOf('openwaggle_docs', { action: 'list' }).requested).toBe(
      'Requested OpenWaggle docs',
    )
  })

  it('shows a powershell command the way a bash command shows', () => {
    expect(labelOf('powershell', { command: 'dir' })).toEqual({
      running: 'Running `dir`',
      done: 'Ran `dir`',
      requested: 'Requested powershell `dir`',
    })
  })

  it('describes the web search tools, naming a search by the services in its result', () => {
    const details = { queryProviders: [{ query: 'q', providers: ['exa', 'searxng'] }] }
    expect(openWaggleToolLabel('web_search', { query: 'q' }, null, details)?.done).toBe(
      'Searched the web with Exa and searxng · q',
    )
    expect(labelOf('web_search', { query: 'q' }).done).toBe('Searched the web · q')
    expect(labelOf('web_search', { queries: ['a', 'b', 'c'] }).running).toBe(
      'Searching the web · 3 queries...',
    )
    expect(labelOf('fetch_content', { urls: ['a', 'b'] }).done).toBe('Read 2 pages')
    expect(labelOf('get_search_content', { responseId: 'r' }).done).toBe('Read saved results')
    expect(labelOf('source_check', { claim: 'Bun is fast' }).requested).toBe(
      'Requested source check · Bun is fast',
    )
  })

  it('names every service as the result names it', () => {
    const details = {
      queryProviders: [
        { query: 'a', providers: ['brave'] },
        { query: 'b', providers: ['custom-intranet'] },
      ],
      serviceNames: { brave: 'Brave Search', 'custom-intranet': 'Intranet' },
    }
    expect(openWaggleToolLabel('web_search', { queries: ['a', 'b'] }, null, details)?.done).toBe(
      'Searched the web with Brave Search and Intranet · 2 queries',
    )
  })

  it('names Exa and OpenAI in a result recorded before results named their services', () => {
    const details = { queryProviders: [{ query: 'q', providers: ['openai', 'exa', 'brave'] }] }
    expect(openWaggleToolLabel('web_search', { query: 'q' }, null, details)?.done).toBe(
      'Searched the web with OpenAI, Exa and brave · q',
    )
  })

  it('names the service that answered, not the one at its limit', () => {
    const details = {
      queryProviders: [{ query: 'q', providers: ['brave'], limitReached: ['exa'] }],
      serviceNames: { brave: 'Brave Search', exa: 'Exa' },
      limitReached: [{ service: 'exa', name: 'Exa', free: true }],
    }
    expect(openWaggleToolLabel('web_search', { query: 'q' }, null, details)?.done).toBe(
      'Searched the web with Brave Search · q',
    )
  })

  it('says which service reached its limit when none was left to answer', () => {
    const details = {
      queryProviders: [{ query: 'q', providers: [], limitReached: ['exa'] }],
      limitReached: [{ service: 'exa', name: 'Exa', free: true }],
    }
    expect(openWaggleToolLabel('web_search', { query: 'q' }, null, details)?.done).toBe(
      'Exa reached its free limit',
    )
    const keyed = {
      queryProviders: [{ query: 'q', providers: ['brave'], limitReached: ['exa', 'brave'] }],
      limitReached: [
        { service: 'exa', name: 'Exa', free: false },
        { service: 'brave', name: 'Brave Search', free: false },
      ],
    }
    expect(openWaggleToolLabel('web_search', { query: 'q' }, null, keyed)?.done).toBe(
      'Exa and Brave Search reached their limit',
    )
  })

  it('says a browser preview visit to a search page is a search in the browser', () => {
    expect(
      labelOf('preview_navigate', { url: 'https://duckduckgo.com/?q=electricity%20price' }).done,
    ).toBe('Searched in the browser on duckduckgo.com')
    expect(
      labelOf('preview_open', { target: { kind: 'url', url: 'https://duckduckgo.com/?q=a' } })
        .running,
    ).toBe('Searching in the browser on duckduckgo.com...')
    expect(labelOf('preview_navigate', { url: 'https://duckduckgo.com/about' }).done).toBe(
      'Navigated to https://duckduckgo.com/about',
    )
  })

  it('leaves Pi-native and unknown tools to their Pi names', () => {
    expect(openWaggleToolLabel('my_extension_tool', {})).toBeNull()
    expect(openWaggleToolLabel('preview_unknown', {})).toBeNull()
  })
})
