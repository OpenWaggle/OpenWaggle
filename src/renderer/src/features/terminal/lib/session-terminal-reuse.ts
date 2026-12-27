import { TERMINAL } from '@shared/constants/resource-limits'
import {
  getTerminalActivityStatus,
  getTerminalProjectActionPending,
  useTerminalActivityStore,
} from '../state/terminal-activity-store'
import { useTerminalStore } from '../state/terminal-store'
import type {
  TerminalGroupState,
  TerminalPaneState,
  TerminalState,
  TerminalTabState,
} from '../state/terminal-store-types'
import type { TerminalInputClient } from './terminal-input-dispatch-types'
import { terminalInputDispatcher } from './terminal-input-dispatcher'
import { runtimeKeyOf } from './terminal-owner'

interface RecentCommandRecord {
  readonly revision: number
  readonly sentAt: number
}

const SETUP_TAB_ID_PREFIX = 'setup-'
const MAX_RECENT_COMMAND_RECORDS = 128

/**
 * Grace window before a terminal that just received a command may be reused when the Host
 * activity snapshot revision did not advance (for example a shell builtin like `echo` or a short
 * command that finished between 1,000 ms polls).
 */
export const RECENT_COMMAND_SETTLE_MS = TERMINAL.PROJECT_ACTION_IDLE_FALLBACK_MS

const recentCommandByRuntimeKey = new Map<string, RecentCommandRecord>()
const stagedUnsubmittedRuntimeKeys = new Set<string>()
const activeDrainSubscriptions = new Set<() => void>()

function isRecentCommandSettled(record: RecentCommandRecord, now: number, currentRevision: number) {
  const elapsed = now - record.sentAt
  return (
    elapsed >= RECENT_COMMAND_SETTLE_MS ||
    (currentRevision > record.revision && elapsed >= TERMINAL.ACTIVITY_POLL_MS)
  )
}

function pruneRecentCommandRecords(now: number, currentRevision: number) {
  for (const [key, record] of recentCommandByRuntimeKey) {
    if (isRecentCommandSettled(record, now, currentRevision)) recentCommandByRuntimeKey.delete(key)
  }
  while (recentCommandByRuntimeKey.size > MAX_RECENT_COMMAND_RECORDS) {
    const oldest = recentCommandByRuntimeKey.keys().next().value
    if (oldest === undefined) break
    recentCommandByRuntimeKey.delete(oldest)
  }
}

function pruneStagedUnsubmittedKeys(state: TerminalState) {
  for (const runtimeKey of stagedUnsubmittedRuntimeKeys) {
    const stillPresent = Object.values(state.groups).some((group) =>
      group.tabs.some((tab) =>
        tab.panes.some(
          (pane) =>
            runtimeKey.endsWith(`::${pane.terminalId}`) && state.exits[runtimeKey] === undefined,
        ),
      ),
    )
    if (!stillPresent) stagedUnsubmittedRuntimeKeys.delete(runtimeKey)
  }
}

function noteStagedUnsubmitted(runtimeKey: string) {
  pruneStagedUnsubmittedKeys(useTerminalStore.getState())
  stagedUnsubmittedRuntimeKeys.add(runtimeKey)
  while (stagedUnsubmittedRuntimeKeys.size > MAX_RECENT_COMMAND_RECORDS) {
    const oldest = stagedUnsubmittedRuntimeKeys.values().next().value
    if (oldest === undefined) break
    stagedUnsubmittedRuntimeKeys.delete(oldest)
  }
}

function hasUnsettledRecentCommand(runtimeKey: string) {
  const record = recentCommandByRuntimeKey.get(runtimeKey)
  if (record === undefined) return false
  if (isRecentCommandSettled(record, Date.now(), useTerminalActivityStore.getState().revision)) {
    recentCommandByRuntimeKey.delete(runtimeKey)
    return false
  }
  return true
}

function noteCommandDispatched(runtimeKey: string) {
  const now = Date.now()
  const revision = useTerminalActivityStore.getState().revision
  pruneRecentCommandRecords(now, revision)
  recentCommandByRuntimeKey.delete(runtimeKey)
  recentCommandByRuntimeKey.set(runtimeKey, { revision, sentAt: now })
}

function hasLivePane(groups: TerminalState['groups'], terminalId: string) {
  return Object.values(groups).some((group) =>
    group.tabs.some((tab) => tab.panes.some((pane) => pane.terminalId === terminalId)),
  )
}

/**
 * Records a dispatched command and releases `client` once queued input finishes draining so the
 * settle grace window is anchored to actual PTY delivery for slow-starting shells.
 */
export function trackSessionCommandDispatch(
  ownerKey: string,
  terminalId: string,
  submit: boolean | undefined,
  client: TerminalInputClient,
) {
  const runtimeKey = runtimeKeyOf(ownerKey, terminalId)
  if (submit === false) {
    noteStagedUnsubmitted(runtimeKey)
    client.release()
    return
  }
  noteCommandDispatched(runtimeKey)
  const snapshot = client.snapshot()
  if (
    snapshot.error !== null ||
    snapshot.shellGone ||
    (snapshot.queuedChunks === 0 && !snapshot.waiting)
  ) {
    client.release()
    return
  }
  let settled = false
  let unsubscribeClient: () => void = () => undefined
  let unsubscribeStore: () => void = () => undefined
  const finish = () => {
    if (settled) return
    settled = true
    activeDrainSubscriptions.delete(finish)
    unsubscribeClient()
    unsubscribeStore()
    client.release()
  }
  activeDrainSubscriptions.add(finish)
  unsubscribeClient = client.subscribe((next) => {
    if (next.error !== null || next.shellGone) {
      finish()
      return
    }
    if (next.queuedChunks > 0 || next.waiting) return
    noteCommandDispatched(runtimeKey)
    finish()
  })
  if (settled) {
    unsubscribeClient()
    return
  }
  unsubscribeStore = useTerminalStore.subscribe((state) => {
    if (state.exits[runtimeKey] !== undefined || !hasLivePane(state.groups, terminalId)) {
      finish()
    }
  })
}

function orderedTabs(group: TerminalGroupState) {
  const activeTab = group.tabs.find((tab) => tab.id === group.activeTabId)
  const others = group.tabs.filter((tab) => tab.id !== group.activeTabId).reverse()
  return activeTab === undefined ? others : [activeTab, ...others]
}

function orderedPanes(tab: TerminalTabState) {
  const activePane = tab.panes.find((pane) => pane.terminalId === tab.activePaneId)
  const others = tab.panes.filter((pane) => pane.terminalId !== tab.activePaneId)
  return activePane === undefined ? others : [activePane, ...others]
}

interface ReusableIdlePane {
  readonly tabId: string
  readonly terminalId: string
  readonly client: TerminalInputClient
}

function isReusableIdlePane(
  ownerKey: string,
  state: TerminalState,
  pane: TerminalPaneState,
  cwd: string,
) {
  if (pane.cwd !== cwd || pane.launchEnv !== undefined) return false
  const runtimeKey = runtimeKeyOf(ownerKey, pane.terminalId)
  if (stagedUnsubmittedRuntimeKeys.has(runtimeKey)) return false
  if (state.exits[runtimeKey] !== undefined) return false
  if (getTerminalActivityStatus(ownerKey, pane.terminalId) !== 'idle') return false
  if (getTerminalProjectActionPending(ownerKey, pane.terminalId)) return false
  if (terminalInputDispatcher.hasPendingProjectAction(ownerKey, pane.terminalId)) return false
  return !hasUnsettledRecentCommand(runtimeKey)
}

export function findReusableIdlePane(ownerKey: string, layoutOwnerKey: string, cwd: string) {
  const state = useTerminalStore.getState()
  const group = state.groups[layoutOwnerKey]
  if (group === undefined) return null

  for (const tab of orderedTabs(group)) {
    if (tab.id.startsWith(SETUP_TAB_ID_PREFIX)) continue
    for (const pane of orderedPanes(tab)) {
      if (!isReusableIdlePane(ownerKey, state, pane, cwd)) continue
      const client = terminalInputDispatcher.acquire(ownerKey, pane.terminalId)
      const snapshot = client.snapshot()
      if (
        snapshot.queuedChunks === 0 &&
        !snapshot.waiting &&
        snapshot.error === null &&
        !snapshot.shellGone
      ) {
        return {
          tabId: tab.id,
          terminalId: pane.terminalId,
          client,
        } satisfies ReusableIdlePane
      }
      client.release()
    }
  }
  return null
}

export function resetSessionTerminalReuseForTests() {
  for (const finish of [...activeDrainSubscriptions]) finish()
  recentCommandByRuntimeKey.clear()
  stagedUnsubmittedRuntimeKeys.clear()
}
