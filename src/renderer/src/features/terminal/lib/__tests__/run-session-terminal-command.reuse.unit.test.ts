import { TERMINAL } from '@shared/constants/resource-limits'
import type { TerminalActivityStatus } from '@shared/types/terminal'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useTerminalActivityStore } from '../../state/terminal-activity-store'
import { useTerminalStore } from '../../state/terminal-store'
import {
  RECENT_COMMAND_SETTLE_MS,
  resetRecentSessionTerminalCommandsForTests,
  runSessionTerminalCommand,
} from '../run-session-terminal-command'
import { terminalInputDispatcher } from '../terminal-input-dispatcher'
import { terminalSidePanelLayoutKey } from '../terminal-owner'

vi.mock('@/shell/workspace-panel-actions', () => ({ showWorkspaceSideTerminal: vi.fn() }))

const SESSION_ID = 'session-reuse'

function publishActivity(
  revision: number,
  entries: readonly {
    readonly terminalId: string
    readonly activityStatus: TerminalActivityStatus
    readonly projectActionPending?: boolean
  }[],
) {
  useTerminalActivityStore.getState().applySnapshot({
    revision,
    truncated: false,
    summaries: entries.map((entry) => ({
      ownerKey: SESSION_ID,
      terminalId: entry.terminalId,
      activityStatus: entry.activityStatus,
      processName: entry.activityStatus === 'running' ? 'node' : null,
      ports: [],
      projectActionPending: entry.projectActionPending ?? false,
      portPreviews: [],
    })),
  })
}

describe('runSessionTerminalCommand idle reuse', () => {
  beforeEach(() => {
    useTerminalStore.setState({ groups: {}, activity: {}, portPreviews: {}, exits: {} })
    useTerminalActivityStore.getState().reset()
    terminalInputDispatcher.clearOwner(SESSION_ID)
    resetRecentSessionTerminalCommandsForTests()
  })

  it('reuses an idle live terminal matching cwd when reuseIdle is true', () => {
    const existingId = useTerminalStore.getState().createTerminal(SESSION_ID, '/repo') ?? ''
    publishActivity(1, [{ terminalId: existingId, activityStatus: 'idle' }])

    const terminalId = runSessionTerminalCommand({
      ownerKey: SESSION_ID,
      cwd: '/repo',
      command: 'git status',
      reuseIdle: true,
    })

    const group = useTerminalStore.getState().groups[SESSION_ID]
    expect(terminalId).toBe(existingId)
    expect(group?.panelOpen).toBe(true)
    expect(group?.tabs).toHaveLength(1)
    expect(group?.tabs[0]?.customName).toBeNull()
    const client = terminalInputDispatcher.acquire(SESSION_ID, existingId)
    expect(client.snapshot().queuedChunks).toBe(1)
    client.release()
  })

  it.each([
    [
      'running foreground command',
      (terminalId: string) => publishActivity(1, [{ terminalId, activityStatus: 'running' }]),
    ],
    [
      'unknown activity status',
      (terminalId: string) => publishActivity(1, [{ terminalId, activityStatus: 'unknown' }]),
    ],
    [
      'pending project action',
      (terminalId: string) =>
        publishActivity(1, [{ terminalId, activityStatus: 'idle', projectActionPending: true }]),
    ],
    [
      'exited shell',
      (terminalId: string) => {
        publishActivity(1, [{ terminalId, activityStatus: 'idle' }])
        useTerminalStore
          .getState()
          .applyRuntimeEvent(SESSION_ID, terminalId, { type: 'exited', exitCode: 0 })
      },
    ],
  ])('opens a fresh tab instead of reusing a terminal with %s', (_label, prepare) => {
    const existingId = useTerminalStore.getState().createTerminal(SESSION_ID, '/repo') ?? ''
    prepare(existingId)

    const terminalId = runSessionTerminalCommand({
      ownerKey: SESSION_ID,
      cwd: '/repo',
      command: 'bun run lint',
      reuseIdle: true,
    })

    expect(terminalId).not.toBeNull()
    expect(terminalId).not.toBe(existingId)
    expect(useTerminalStore.getState().groups[SESSION_ID]?.tabs).toHaveLength(2)
  })

  it('opens a fresh tab instead of reusing a terminal with a different cwd or custom env', () => {
    const store = useTerminalStore.getState()
    const otherCwdId = store.createTerminal(SESSION_ID, '/other-repo') ?? ''
    const customEnvId = store.createTerminal(SESSION_ID, '/repo', { FOO: '1' }) ?? ''
    store.ensureTerminal(SESSION_ID, 'setup-term', '/repo', { customName: 'Setup · Install' })
    publishActivity(1, [
      { terminalId: otherCwdId, activityStatus: 'idle' },
      { terminalId: customEnvId, activityStatus: 'idle' },
      { terminalId: 'setup-term', activityStatus: 'idle' },
    ])

    const terminalId = runSessionTerminalCommand({
      ownerKey: SESSION_ID,
      cwd: '/repo',
      command: 'git status',
      reuseIdle: true,
    })

    expect(terminalId).not.toBeNull()
    expect(terminalId).not.toBe(otherCwdId)
    expect(terminalId).not.toBe(customEnvId)
    expect(terminalId).not.toBe('setup-term')
  })

  it('does not reuse a terminal before the activity poll after a rapid previous command', () => {
    vi.useFakeTimers()
    try {
      const existingId = useTerminalStore.getState().createTerminal(SESSION_ID, '/repo') ?? ''
      publishActivity(1, [{ terminalId: existingId, activityStatus: 'idle' }])

      const first = runSessionTerminalCommand({
        ownerKey: SESSION_ID,
        cwd: '/repo',
        command: 'echo first',
        reuseIdle: true,
      })
      expect(first).toBe(existingId)
      terminalInputDispatcher.clearOwner(SESSION_ID)

      const second = runSessionTerminalCommand({
        ownerKey: SESSION_ID,
        cwd: '/repo',
        command: 'echo second',
        reuseIdle: true,
      })
      expect(second).not.toBe(existingId)
      expect(second).not.toBeNull()

      vi.advanceTimersByTime(TERMINAL.ACTIVITY_POLL_MS)
      publishActivity(2, [
        { terminalId: existingId, activityStatus: 'idle' },
        { terminalId: second ?? '', activityStatus: 'running' },
      ])
      const third = runSessionTerminalCommand({
        ownerKey: SESSION_ID,
        cwd: '/repo',
        command: 'echo third',
        reuseIdle: true,
      })
      expect(third).toBe(existingId)
    } finally {
      vi.useRealTimers()
    }
  })

  it('reuses an idle terminal after a fast builtin command even when activity revision stays unchanged', () => {
    vi.useFakeTimers()
    try {
      const existingId = useTerminalStore.getState().createTerminal(SESSION_ID, '/repo') ?? ''
      publishActivity(1, [{ terminalId: existingId, activityStatus: 'idle' }])

      const first = runSessionTerminalCommand({
        ownerKey: SESSION_ID,
        cwd: '/repo',
        command: 'echo fast-builtin',
        reuseIdle: true,
      })
      expect(first).toBe(existingId)
      terminalInputDispatcher.clearOwner(SESSION_ID)

      vi.advanceTimersByTime(RECENT_COMMAND_SETTLE_MS - 1)
      const duringGrace = runSessionTerminalCommand({
        ownerKey: SESSION_ID,
        cwd: '/repo',
        command: 'echo rapid',
        reuseIdle: true,
      })
      expect(duringGrace).not.toBe(existingId)

      vi.advanceTimersByTime(1)
      const afterGrace = runSessionTerminalCommand({
        ownerKey: SESSION_ID,
        cwd: '/repo',
        command: 'echo reused',
        reuseIdle: true,
      })
      expect(afterGrace).toBe(existingId)
    } finally {
      vi.useRealTimers()
    }
  })

  it('prefers the active idle pane and skips panes with queued input', () => {
    const store = useTerminalStore.getState()
    const firstId = store.createTerminal(SESSION_ID, '/repo') ?? ''
    const secondId = store.createTerminal(SESSION_ID, '/repo') ?? ''
    publishActivity(1, [
      { terminalId: firstId, activityStatus: 'idle' },
      { terminalId: secondId, activityStatus: 'idle' },
    ])

    const activeClient = terminalInputDispatcher.acquire(SESSION_ID, secondId)
    activeClient.enqueue('pending\r')

    const selected = runSessionTerminalCommand({
      ownerKey: SESSION_ID,
      cwd: '/repo',
      command: 'git status',
      reuseIdle: true,
    })
    activeClient.release()
    expect(selected).toBe(firstId)
  })

  it('reuses an idle side-panel terminal when the side-panel layout owns the session terminals', () => {
    const sideKey = terminalSidePanelLayoutKey(SESSION_ID)
    const store = useTerminalStore.getState()
    const sideId = store.createTerminal(sideKey, '/repo') ?? ''
    store.setPanelOpen(sideKey, true)
    publishActivity(1, [{ terminalId: sideId, activityStatus: 'idle' }])

    const selected = runSessionTerminalCommand({
      ownerKey: SESSION_ID,
      cwd: '/repo',
      command: 'pwd',
      reuseIdle: true,
    })
    expect(selected).toBe(sideId)
    expect(useTerminalStore.getState().groups[sideKey]?.tabs).toHaveLength(1)
  })

  it('never reuses a terminal that has unsubmitted staged input (submit: false)', () => {
    vi.useFakeTimers()
    try {
      const stagedId = runSessionTerminalCommand({
        ownerKey: SESSION_ID,
        cwd: '/repo',
        command: 'pi --session /tmp/s.jsonl',
        title: 'pi',
        submit: false,
      })
      expect(stagedId).not.toBeNull()
      terminalInputDispatcher.clearOwner(SESSION_ID)
      publishActivity(1, [{ terminalId: stagedId ?? '', activityStatus: 'idle' }])
      vi.advanceTimersByTime(RECENT_COMMAND_SETTLE_MS * 2)

      const nextId = runSessionTerminalCommand({
        ownerKey: SESSION_ID,
        cwd: '/repo',
        command: 'git status',
        reuseIdle: true,
      })
      expect(nextId).not.toBeNull()
      expect(nextId).not.toBe(stagedId)
    } finally {
      vi.useRealTimers()
    }
  })
})
