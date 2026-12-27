import { TERMINAL } from '@shared/constants/resource-limits'
import type { TerminalActivityStatus, TerminalInputIdentity } from '@shared/types/terminal'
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

const writeTerminalMock = vi.hoisted(() =>
  vi.fn(
    async (
      _ownerKey: string,
      _terminalId: string,
      data: string,
      identity: TerminalInputIdentity,
    ) => ({
      status: 'written' as const,
      acceptedBytes: new TextEncoder().encode(data).byteLength,
      identity,
    }),
  ),
)

vi.mock('@/shared/lib/ipc', () => ({ api: { writeTerminal: writeTerminalMock } }))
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

function runReuse(
  command: string,
  overrides: {
    readonly reuseIdle?: boolean
    readonly submit?: boolean
    readonly title?: string
  } = {},
) {
  return runSessionTerminalCommand({
    ownerKey: SESSION_ID,
    cwd: '/repo',
    command,
    reuseIdle: overrides.reuseIdle ?? true,
    ...(overrides.submit === undefined ? {} : { submit: overrides.submit }),
    ...(overrides.title === undefined ? {} : { title: overrides.title }),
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

    expect(runReuse('git status')).toBe(existingId)
    const group = useTerminalStore.getState().groups[SESSION_ID]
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

    const terminalId = runReuse('bun run lint')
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

    const terminalId = runReuse('git status')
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
      expect(runReuse('echo 1')).toBe(existingId)
      terminalInputDispatcher.clearOwner(SESSION_ID)

      const second = runReuse('echo 2')
      expect(second).not.toBe(existingId)
      expect(second).not.toBeNull()

      vi.advanceTimersByTime(TERMINAL.ACTIVITY_POLL_MS)
      publishActivity(2, [
        { terminalId: existingId, activityStatus: 'idle' },
        { terminalId: second ?? '', activityStatus: 'running' },
      ])
      expect(runReuse('echo 3')).toBe(existingId)
    } finally {
      vi.useRealTimers()
    }
  })

  it('reuses an idle terminal after a fast builtin even when activity revision stays unchanged', () => {
    vi.useFakeTimers()
    try {
      const existingId = useTerminalStore.getState().createTerminal(SESSION_ID, '/repo') ?? ''
      publishActivity(1, [{ terminalId: existingId, activityStatus: 'idle' }])
      expect(runReuse('echo 1')).toBe(existingId)
      terminalInputDispatcher.clearOwner(SESSION_ID)

      vi.advanceTimersByTime(RECENT_COMMAND_SETTLE_MS - 1)
      expect(runReuse('echo 2')).not.toBe(existingId)

      vi.advanceTimersByTime(1)
      expect(runReuse('echo 3')).toBe(existingId)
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
    expect(runReuse('git status')).toBe(firstId)
    activeClient.release()
  })

  it('reuses an idle side-panel terminal when the side-panel layout owns the session terminals', () => {
    const sideKey = terminalSidePanelLayoutKey(SESSION_ID)
    const store = useTerminalStore.getState()
    const sideId = store.createTerminal(sideKey, '/repo') ?? ''
    store.setPanelOpen(sideKey, true)
    publishActivity(1, [{ terminalId: sideId, activityStatus: 'idle' }])

    expect(runReuse('pwd')).toBe(sideId)
    expect(useTerminalStore.getState().groups[sideKey]?.tabs).toHaveLength(1)
  })

  it.each([
    ['fresh tab', false],
    ['reused idle tab', true],
  ])('never reuses a terminal after unsubmitted staged input on a %s', (_label, reuseIdle) => {
    vi.useFakeTimers()
    try {
      const preExistingId = reuseIdle
        ? (useTerminalStore.getState().createTerminal(SESSION_ID, '/repo') ?? '')
        : null
      if (preExistingId !== null) {
        publishActivity(1, [{ terminalId: preExistingId, activityStatus: 'idle' }])
      }
      const stagedId = runReuse('pi --session /tmp/s.jsonl', {
        title: 'pi',
        submit: false,
        reuseIdle,
      })
      expect(stagedId).not.toBeNull()
      if (preExistingId !== null) expect(stagedId).toBe(preExistingId)
      terminalInputDispatcher.clearOwner(SESSION_ID)
      publishActivity(2, [{ terminalId: stagedId ?? '', activityStatus: 'idle' }])
      vi.advanceTimersByTime(RECENT_COMMAND_SETTLE_MS * 2)

      const nextId = runReuse('git status')
      expect(nextId).not.toBeNull()
      expect(nextId).not.toBe(stagedId)
    } finally {
      vi.useRealTimers()
    }
  })

  it('anchors the settle grace window to when a queued command actually drains', async () => {
    vi.useFakeTimers()
    try {
      const existingId = useTerminalStore.getState().createTerminal(SESSION_ID, '/repo') ?? ''
      publishActivity(1, [{ terminalId: existingId, activityStatus: 'idle' }])
      expect(runReuse('sleep 5')).toBe(existingId)

      // Shell takes longer than RECENT_COMMAND_SETTLE_MS to attach and drain the queued write.
      vi.advanceTimersByTime(RECENT_COMMAND_SETTLE_MS * 2)
      const client = terminalInputDispatcher.acquire(SESSION_ID, existingId)
      client.markOpen({ phase: 'ready', generation: 1 }, 0, 'inc-1')
      await vi.waitFor(() => expect(client.snapshot().queuedChunks).toBe(0))
      client.release()

      expect(runReuse('echo collision')).not.toBe(existingId)
      vi.advanceTimersByTime(RECENT_COMMAND_SETTLE_MS)
      expect(runReuse('echo reused')).toBe(existingId)
    } finally {
      vi.useRealTimers()
    }
  })

  it('closes a fresh tab when enqueue is rejected for exceeding pending input capacity', () => {
    const oversized = 'a'.repeat(TERMINAL.MAX_PENDING_INPUT_BYTES + 1)
    expect(runReuse(oversized, { reuseIdle: false })).toBeNull()
    expect(useTerminalStore.getState().groups[SESSION_ID]?.tabs ?? []).toHaveLength(0)
  })

  it('releases the drain client and subscription if a write fails or the pane closes before draining', async () => {
    const originalAcquire = terminalInputDispatcher.acquire.bind(terminalInputDispatcher)
    const releaseSpies: ReturnType<typeof vi.fn>[] = []
    const unsubscribeSpies: ReturnType<typeof vi.fn>[] = []
    const acquireSpy = vi
      .spyOn(terminalInputDispatcher, 'acquire')
      .mockImplementation((ownerKey, terminalId) => {
        const client = originalAcquire(ownerKey, terminalId)
        const releaseSpy = vi.fn(client.release.bind(client))
        const subscribeOriginal = client.subscribe.bind(client)
        const wrappedSubscribe: typeof client.subscribe = (listener) => {
          const unsub = subscribeOriginal(listener)
          const unsubSpy = vi.fn(unsub)
          unsubscribeSpies.push(unsubSpy)
          return unsubSpy
        }
        releaseSpies.push(releaseSpy)
        return { ...client, release: releaseSpy, subscribe: wrappedSubscribe }
      })

    try {
      writeTerminalMock.mockRejectedValueOnce(new Error('pty broken'))
      const failingId = runReuse('echo fail', { reuseIdle: false }) ?? ''
      expect(failingId).not.toBe('')
      expect(releaseSpies[0]).not.toHaveBeenCalled()
      expect(unsubscribeSpies[0]).not.toHaveBeenCalled()

      const probeClient = originalAcquire(SESSION_ID, failingId)
      probeClient.markOpen({ phase: 'ready', generation: 1 }, 0, 'inc-fail')
      await vi.waitFor(() => expect(probeClient.snapshot().error).not.toBeNull())
      expect(releaseSpies[0]).toHaveBeenCalledOnce()
      expect(unsubscribeSpies[0]).toHaveBeenCalledOnce()
      probeClient.release()

      const closingId = runReuse('echo close', { reuseIdle: false }) ?? ''
      expect(closingId).not.toBe('')
      expect(releaseSpies[1]).not.toHaveBeenCalled()
      expect(unsubscribeSpies[1]).not.toHaveBeenCalled()

      useTerminalStore.getState().closePane(SESSION_ID, closingId)
      expect(releaseSpies[1]).toHaveBeenCalledOnce()
      expect(unsubscribeSpies[1]).toHaveBeenCalledOnce()
    } finally {
      acquireSpy.mockRestore()
    }
  })
})
