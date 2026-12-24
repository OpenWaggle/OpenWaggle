import { decodeHostUiV1Request } from '@shared/schemas/host-ui-protocol'
import type { ActionManagementRequest } from '@shared/types/action-management'
import {
  HOST_UI_REVISION_35_ATTACHMENTS_READ_ONLY_CHANNELS,
  HOST_UI_REVISION_35_ATTACHMENTS_SETTLING_CHANNELS,
} from '@shared/types/host-ui-machine-channels/attachments'
import {
  HOST_UI_REVISION_35_CONFIG_READ_ONLY_CHANNELS,
  HOST_UI_REVISION_35_CONFIG_SETTLING_CHANNELS,
} from '@shared/types/host-ui-machine-channels/config'
import {
  HOST_UI_REVISION_35_GIT_READ_ONLY_CHANNELS,
  HOST_UI_REVISION_35_GIT_SETTLING_CHANNELS,
} from '@shared/types/host-ui-machine-channels/git'
import {
  HOST_UI_REVISION_35_PROVIDER_SIGN_IN_READ_ONLY_CHANNELS,
  HOST_UI_REVISION_35_PROVIDER_SIGN_IN_SETTLING_CHANNELS,
} from '@shared/types/host-ui-machine-channels/provider-sign-in'
import {
  HOST_UI_REVISION_35_TERMINAL_READ_ONLY_CHANNELS,
  HOST_UI_REVISION_35_TERMINAL_SETTLING_CHANNELS,
} from '@shared/types/host-ui-machine-channels/terminal'
import {
  HOST_UI_REVISION_35_WORKSPACE_FILES_READ_ONLY_CHANNELS,
  HOST_UI_REVISION_35_WORKSPACE_FILES_SETTLING_CHANNELS,
} from '@shared/types/host-ui-machine-channels/workspace-files'
import { HOST_UI_REVISION_35_SETTLING_CHANNELS } from '@shared/types/host-ui-machine-channels/revision-35'
import { HOST_UI_CONTRACT_VERSION, type HostBackedGuiChannel } from '@shared/types/host-ui-protocol'
import { HOST_UI_REVISION_39_READ_ONLY_CHANNELS } from '@shared/types/host-ui-revision-39'
import { HOST_UI_REVISION_40_PARALLEL_WAGGLE_READ_ONLY_CHANNELS } from '@shared/types/host-ui-revision-40'
import { describe, expect, it } from 'vitest'
import { READ_ONLY_HOST_UI_CHANNELS } from '../../application/host-ui-read-only-invocation'
import { isAdmittedWhileDraining } from '../local-session-drain-admission'
import { ATTACHMENTS_DRAIN_DECISIONS } from './drain-decisions/attachments'
import { CONFIG_DRAIN_DECISIONS } from './drain-decisions/config'
import { addAreaDecisions } from './drain-decisions/drain-decisions'
import { GIT_DRAIN_DECISIONS } from './drain-decisions/git'
import { MEMORY_DRAIN_ADMITTED } from './drain-decisions/memory'
import { PROVIDER_SIGN_IN_DRAIN_DECISIONS } from './drain-decisions/provider-sign-in'
import { TERMINAL_DRAIN_DECISIONS } from './drain-decisions/terminal'
import { WORKSPACE_FILES_DRAIN_DECISIONS } from './drain-decisions/workspace-files'

const query = (value: Record<string, unknown>) => ({
  contract: 'session-query-v2',
  request: { query: value },
})
const control = (operation: string) => ({
  contract: 'session-control-v2',
  request: { command: { operation } },
})

/** An Action request exactly as the desktop app puts it on the wire. */
function action(operation: ActionManagementRequest['operation']) {
  const management: ActionManagementRequest = { scope: { projectPath: '/repo' }, operation }
  const request = decodeHostUiV1Request({
    contractVersion: HOST_UI_CONTRACT_VERSION,
    requestId: 'request-1',
    channel: 'project-actions:manage',
    args: [{ kind: 'value', value: management }],
  })
  return { contract: 'host-ui-v1', request }
}

/** Any Host UI request as the desktop app puts it on the wire. */
function hostUi(channel: HostBackedGuiChannel, args: readonly unknown[]) {
  const request = decodeHostUiV1Request({
    contractVersion: HOST_UI_CONTRACT_VERSION,
    requestId: 'request-1',
    channel,
    args: args.map((value) =>
      value === undefined ? { kind: 'undefined' } : { kind: 'value', value },
    ),
  })
  return { contract: 'host-ui-v1', request }
}

describe('commands a draining Session Host still accepts', () => {
  it('keeps open Follow-up edits alive and lets them be released', () => {
    const renew = (operation: string) => ({
      contract: 'local-ui-v1',
      request: { command: { operation, sessionId: 's-1', followUpId: 'f-1', holdId: 'h-1' } },
    })
    expect(isAdmittedWhileDraining(renew('renew-follow-up-edit-hold'))).toBe(true)
    expect(isAdmittedWhileDraining(renew('pin'))).toBe(false)
    expect(isAdmittedWhileDraining(control('queue-edit-cancel'))).toBe(true)
    expect(isAdmittedWhileDraining(control('queue-edit-begin'))).toBe(false)
    expect(isAdmittedWhileDraining(control('queue-edit-save'))).toBe(false)
  })

  it("keeps answering the desktop app's reads", () => {
    expect(isAdmittedWhileDraining(hostUi('settings:get', []))).toBe(true)
    expect(isAdmittedWhileDraining(hostUi('sessions:get-detail', ['s-1']))).toBe(true)
    expect(isAdmittedWhileDraining(hostUi('agent:list-active-runs', [undefined]))).toBe(true)
    expect(isAdmittedWhileDraining(action({ type: 'runs' }))).toBe(true)
    expect(
      isAdmittedWhileDraining(
        hostUi('agent-definitions:manage', [{ command: { operation: 'list' } }]),
      ),
    ).toBe(true)
    expect(isAdmittedWhileDraining(hostUi('sessions:set-model', ['s-1', 'openai/gpt-5']))).toBe(
      false,
    )
  })

  it('accepts commands that end or unblock active work', () => {
    for (const payload of [
      { contract: 'local-host-v1' },
      query({ operation: 'read', sessionId: 's-1' }),
      query({
        operation: 'search',
        query: 'x',
        mode: 'lexical',
        requireFresh: true,
        waitTimeoutMs: 5,
      }),
      query({ operation: 'search', query: 'x', mode: 'semantic' }),
      { contract: 'local-compaction-cancel-v1' },
      { contract: 'session-waggle-cancel-v1' },
      control('interrupt'),
      control('interrupt-descendants'),
      control('approval-respond'),
      control('request-respond'),
      control('queue-pause'),
      control('export-cancel'),
      action({ type: 'stop', runId: 'run-1' }),
      action({ type: 'output', runId: 'run-1', afterOffset: 0 }),
      action({ type: 'stop-setup', attemptId: 'attempt-1' }),
      // Restart now on an update stops the Runs a drain waits for (#667).
      hostUi('agent:interrupt-runs-for-update', []),
    ]) {
      expect(isAdmittedWhileDraining(payload)).toBe(true)
    }
  })

  it('refuses commands that start new work', () => {
    for (const payload of [
      { contract: 'session-lifecycle-v2' },
      { contract: 'local-compaction-v1' },
      query({ operation: 'wait', targets: [] }),
      query({ operation: 'exports-wait', exportOperationId: 'e-1' }),
      query({
        operation: 'search',
        query: 'x',
        mode: 'semantic',
        requireFresh: true,
        waitTimeoutMs: 60_000,
      }),
      hostUi('agent:get-context-usage', ['s-1']),
      hostUi('providers:get-models', ['/repo']),
      // A new sign-in would hold the drain open until the person finishes it.
      hostUi('auth:start-oauth', ['openai']),
      hostUi('mcp:inspect-server', [{ projectPath: null, name: 'docs' }]),
      hostUi('mcp:add-server', [{ projectPath: null, name: 'docs', scope: 'global', entry: {} }]),
      hostUi('mcp:sign-in', [{ projectPath: null, name: 'docs' }]),
      hostUi('agent-definitions:manage', [{ command: { operation: 'refresh-plan' } }]),
      hostUi('change-request-watch:start', ['s', { url: 'u' }, 'closed']),
      control('message'),
      control('follow-up'),
      action({ type: 'start', actionId: 'dev', requestId: 'request-2' }),
      { contract: 'host-ui-v1', request: { channel: 'sessions:set-model', args: [] } },
      { contract: 'desktop-service-v1' },
      null,
      'session-query-v2',
    ]) {
      expect(isAdmittedWhileDraining(payload)).toBe(false)
    }
  })

  it('decides explicitly for every read-only desktop channel', () => {
    // Add a new read-only channel here: admitted only if it starts no work and loads no Pi.
    const admitted = new Set<HostBackedGuiChannel>([
      'agent:list-active-runs',
      'sessions:get-detail',
      'sessions:list-by-ids',
      'sessions:list-page',
      'sessions:list-projects',
      'sessions:list-hive-page',
      'sessions:list-hive-tree-page',
      'sessions:list-pending-reports',
      // One SQLite read of the Host's links; no provider is asked.
      'linked-change-requests:list',
      'linked-change-requests:summaries',
      // One read through the change-request service's cache; it writes nothing and starts no Run.
      'change-request:read',
      'change-requests:list',
      'change-requests:figure',
      'sessions:note-change-state',
      'sessions:list-saved-notes',
      'sessions:list-archived-branches',
      'sessions:query-archived-items',
      'sessions:list-archived-item-refs',
      'sessions:get-tree',
      'sessions:get-workspace',
      'sessions:search-tree',
      'sessions:turn-checkpoints:list',
      'sessions:turn-diff:get',
      'sessions:turn-diff-files:get',
      'sessions:turn-diff-files:list',
      'sessions:pins:list',
      'sessions:resources:get',
      'sessions:resources:locate-image',
      'sessions:resources:node-page',
      'sessions:resources:list-by-node-ids',
      'sessions:resources:thumbnail',
      'settings:get',
      'extensions:list-packages',
      'extensions:list-contributions',
      'mcp:list-secrets',
      'mcp:get-configuration',
      // Reads the files and the warm connections' last state; it never connects.
      'mcp:get-server-statuses',
      'mcp:preview-imports',
      'mcp:search-registry',
      'mcp:get-registry-server',
      // A Session's MCP switch is Session state; reading it touches no server.
      'mcp:get-session-enabled',
      'docs:discover',
      'skills:list',
      'skills:get-preview',
      'agent-definitions:list-display',
      'agent-definitions:get-preview',
      'git:change-request:panel',
      'git:change-request:merge-candidate',
      'git:session:verify-working-path',
      'worktrees:automatic-removal-log',
      // The Host's outstanding Desktop notifications, held in memory.
      'desktop-notifications:list',
      ...MEMORY_DRAIN_ADMITTED,
      'first-run:detect-ollama', // One request to a local Ollama, bounded at 1.5 s.
      // One GET to the provider's usage endpoint, bounded at 15 s; no Pi runtime is built.
      'providers:get-usage',
      ...HOST_UI_REVISION_39_READ_ONLY_CHANNELS, // A short file read or a Host database read.
      ...HOST_UI_REVISION_40_PARALLEL_WAGGLE_READ_ONLY_CHANNELS, // A short read of waggle.json.
    ])
    const refused = new Set<HostBackedGuiChannel>([
      'agent:get-context-usage',
      // Builds a Pi session over the Session's file to read its extensions' commands.
      'agent:list-extension-commands',
      'providers:get-models',
      'agent-definitions:discover-imports', // Plans each file it finds with Pi's model catalog.
      // Lists an App server's resources and prompts over a pooled connection, opening one.
      'mcp:list-app-catalog',
      'worktrees:measure',
      'worktrees:inventory',
    ])

    // Each area of machine work decides its own channels in `drain-decisions/<area>.ts`.
    const settles = new Set<HostBackedGuiChannel>()
    const lists = { admitted, refused, settles }
    addAreaDecisions(
      lists,
      HOST_UI_REVISION_35_GIT_READ_ONLY_CHANNELS,
      GIT_DRAIN_DECISIONS,
      HOST_UI_REVISION_35_GIT_SETTLING_CHANNELS,
    )
    addAreaDecisions(
      lists,
      HOST_UI_REVISION_35_TERMINAL_READ_ONLY_CHANNELS,
      TERMINAL_DRAIN_DECISIONS,
      HOST_UI_REVISION_35_TERMINAL_SETTLING_CHANNELS,
    )
    addAreaDecisions(
      lists,
      HOST_UI_REVISION_35_WORKSPACE_FILES_READ_ONLY_CHANNELS,
      WORKSPACE_FILES_DRAIN_DECISIONS,
      HOST_UI_REVISION_35_WORKSPACE_FILES_SETTLING_CHANNELS,
    )
    addAreaDecisions(
      lists,
      HOST_UI_REVISION_35_PROVIDER_SIGN_IN_READ_ONLY_CHANNELS,
      PROVIDER_SIGN_IN_DRAIN_DECISIONS,
      HOST_UI_REVISION_35_PROVIDER_SIGN_IN_SETTLING_CHANNELS,
    )
    addAreaDecisions(
      lists,
      HOST_UI_REVISION_35_ATTACHMENTS_READ_ONLY_CHANNELS,
      ATTACHMENTS_DRAIN_DECISIONS,
      HOST_UI_REVISION_35_ATTACHMENTS_SETTLING_CHANNELS,
    )
    addAreaDecisions(
      lists,
      HOST_UI_REVISION_35_CONFIG_READ_ONLY_CHANNELS,
      CONFIG_DRAIN_DECISIONS,
      HOST_UI_REVISION_35_CONFIG_SETTLING_CHANNELS,
    )

    expect(new Set([...admitted, ...refused])).toEqual(READ_ONLY_HOST_UI_CHANNELS)
    expect(settles).toEqual(new Set(HOST_UI_REVISION_35_SETTLING_CHANNELS))
    for (const channel of settles) {
      expect([channel, isAdmittedWhileDraining(hostUi(channel, []))]).toEqual([channel, true])
    }
    for (const channel of READ_ONLY_HOST_UI_CHANNELS) {
      expect([channel, isAdmittedWhileDraining(hostUi(channel, []))]).toEqual([
        channel,
        admitted.has(channel),
      ])
    }
    expect(
      isAdmittedWhileDraining(
        hostUi('agent-definitions:manage', [{ command: { operation: 'import-plan' } }]),
      ),
    ).toBe(false)
    // Channels whose arguments decide whether they only read.
    const reads = ['catalog', 'discover', 'runs', 'preparation', 'retained-preparation'] as const
    for (const type of reads) {
      expect([type, isAdmittedWhileDraining(action({ type }))]).toEqual([type, true])
    }
  })
})
