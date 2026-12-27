import { TERMINAL } from '@shared/constants/resource-limits'
import { showWorkspaceSideTerminal } from '@/shell/workspace-panel-actions'
import { useActionOutputViewStore } from '../state/action-output-view-store'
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
import {
  rememberTerminalLayoutFocus,
  resolveTerminalCommandLayoutOwner,
} from './terminal-focus-location'
import type { TerminalInputClient } from './terminal-input-dispatch-types'
import { terminalInputDispatcher } from './terminal-input-dispatcher'
import { runtimeKeyOf } from './terminal-owner'

interface SessionTerminalCommand {
  /** The Session's terminal runtime owner (ADR 0030). */
  readonly ownerKey: string
  /** Working path the terminal runs in. */
  readonly cwd: string
  readonly command: string
  /** Optional custom tab title when a fresh tab is opened. */
  readonly title?: string
  /** False types the command without running it, for the user to check and press Enter. */
  readonly submit?: boolean
  /**
   * True reuses an idle live terminal pane in the target layout whose launch cwd matches `cwd`
   * and carries no custom launch environment, instead of opening a fresh tab every time.
   */
  readonly reuseIdle?: boolean
}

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

/**
 * Tracks commands recently dispatched through `runSessionTerminalCommand` so rapid clicks do not
 * reuse a terminal before the next activity poll reports the first command as running.
 */
const recentCommandByRuntimeKey = new Map<string, RecentCommandRecord>()

/**
 * Terminals that received unsubmitted text (`submit: false`, such as `pi --session <file>`).
 * Reusing them while idle would append and execute the staged prompt text.
 */
const stagedUnsubmittedRuntimeKeys = new Set<string>()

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

function isRecentCommandSettled(record: RecentCommandRecord, now: number, currentRevision: number) {
  const elapsed = now - record.sentAt
  return (
    elapsed >= RECENT_COMMAND_SETTLE_MS ||
    (currentRevision > record.revision && elapsed >= TERMINAL.ACTIVITY_POLL_MS)
  )
}

function pruneRecentCommandRecords(now: number, currentRevision: number) {
  for (const [key, record] of recentCommandByRuntimeKey) {
    if (isRecentCommandSettled(record, now, currentRevision)) {
      recentCommandByRuntimeKey.delete(key)
    }
  }
  while (recentCommandByRuntimeKey.size > MAX_RECENT_COMMAND_RECORDS) {
    const oldest = recentCommandByRuntimeKey.keys().next().value
    if (oldest === undefined) break
    recentCommandByRuntimeKey.delete(oldest)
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
  if (hasUnsettledRecentCommand(runtimeKey)) return false
  return true
}

function findReusableIdlePane(ownerKey: string, layoutOwnerKey: string, cwd: string) {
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

function focusMountedTerminalPane(terminalId: string) {
  if (typeof document === 'undefined' || typeof requestAnimationFrame !== 'function') return
  requestAnimationFrame(() => {
    const pane = [...document.querySelectorAll<HTMLElement>('[data-terminal-pane]')].find(
      (candidate) => candidate.getAttribute('data-terminal-pane') === terminalId,
    )
    pane?.querySelector<HTMLTextAreaElement>('textarea.xterm-helper-textarea')?.focus()
  })
}

function revealTerminalLayout(ownerKey: string, layoutOwnerKey: string) {
  useTerminalStore.getState().setPanelOpen(layoutOwnerKey, true)
  if (layoutOwnerKey !== ownerKey) showWorkspaceSideTerminal(ownerKey)
  useActionOutputViewStore.getState().deactivate(layoutOwnerKey)
  rememberTerminalLayoutFocus(ownerKey, layoutOwnerKey)
}

/**
 * Runs `command` in a Session terminal, opening the Session's visible terminal layout if needed.
 * With `reuseIdle: true`, reuses an idle live pane whose Working path matches `cwd` and carries no
 * custom launch environment; otherwise opens a fresh tab. Input queues until the pane attaches,
 * so the command runs once the shell is ready, unless `submit` is false, which leaves it typed at
 * the prompt. Returns the terminal id, or null when the Session has no terminal owner, Working
 * path, or available terminal.
 */
export function runSessionTerminalCommand(input: SessionTerminalCommand) {
  if (input.ownerKey.length === 0 || input.cwd.length === 0) return null
  const store = useTerminalStore.getState()
  const layoutOwnerKey = resolveTerminalCommandLayoutOwner(input.ownerKey, store.groups)
  const payload = input.submit === false ? input.command : `${input.command}\r`

  if (input.reuseIdle === true) {
    const reusable = findReusableIdlePane(input.ownerKey, layoutOwnerKey, input.cwd)
    if (reusable !== null) {
      const enqueueResult = reusable.client.enqueue(payload)
      reusable.client.release()
      if (enqueueResult.status !== 'accepted') return null
      revealTerminalLayout(input.ownerKey, layoutOwnerKey)
      store.setActiveTab(layoutOwnerKey, reusable.tabId)
      store.setActivePane(layoutOwnerKey, reusable.tabId, reusable.terminalId)
      noteCommandDispatched(runtimeKeyOf(input.ownerKey, reusable.terminalId))
      focusMountedTerminalPane(reusable.terminalId)
      return reusable.terminalId
    }
  }

  const terminalId = store.createTerminal(layoutOwnerKey, input.cwd)
  if (terminalId === null) return null
  revealTerminalLayout(input.ownerKey, layoutOwnerKey)
  if (input.title !== undefined && input.title.length > 0) {
    const tab = useTerminalStore
      .getState()
      .groups[layoutOwnerKey]?.tabs.find((candidate) =>
        candidate.panes.some((pane) => pane.terminalId === terminalId),
      )
    if (tab) store.renameTab(layoutOwnerKey, tab.id, input.title)
  }
  const client = terminalInputDispatcher.acquire(input.ownerKey, terminalId)
  const enqueueResult = client.enqueue(payload)
  // Queued input keeps the dispatcher state alive until the pane attaches and drains it.
  client.release()
  if (enqueueResult.status !== 'accepted') return null
  const runtimeKey = runtimeKeyOf(input.ownerKey, terminalId)
  if (input.submit === false) noteStagedUnsubmitted(runtimeKey)
  else noteCommandDispatched(runtimeKey)
  focusMountedTerminalPane(terminalId)
  return terminalId
}

export function resetRecentSessionTerminalCommandsForTests() {
  recentCommandByRuntimeKey.clear()
  stagedUnsubmittedRuntimeKeys.clear()
}

function hasPane(groups: TerminalState['groups'], terminalId: string) {
  return Object.values(groups).some((group) =>
    group.tabs.some((tab) => tab.panes.some((pane) => pane.terminalId === terminalId)),
  )
}

/**
 * How long after the terminal first reports activity a typed command may take to show up in the
 * foreground. The first report comes when the shell spawns, before a slow profile finishes, so
 * this is generous. A command that exits between two activity samples (a fast failure) is never
 * seen, so the watch ends after this instead of leaving the caller waiting until the terminal
 * closes.
 */
export const COMMAND_START_GRACE_MS = 20_000

/**
 * Calls `onFinished` once after a command observed in the terminal's foreground stops running,
 * the shell exits, the user closes the terminal, or no command appears within
 * {@link COMMAND_START_GRACE_MS} of the terminal's first activity report. Returns an unsubscribe function.
 */
export function watchSessionTerminalCommand(
  ownerKey: string,
  terminalId: string,
  onFinished: () => void,
) {
  const runtimeKey = runtimeKeyOf(ownerKey, terminalId)
  let sawCommand = false
  let sawPane = hasPane(useTerminalStore.getState().groups, terminalId)
  let done = false
  let graceTimer: ReturnType<typeof setTimeout> | null = null
  let unsubscribe: () => void = () => undefined
  const stop = () => {
    done = true
    if (graceTimer !== null) clearTimeout(graceTimer)
    unsubscribe()
  }
  const finish = () => {
    if (done) return
    stop()
    onFinished()
  }
  unsubscribe = useTerminalStore.subscribe((state) => {
    const foreground = state.activity[runtimeKey] ?? null
    if (foreground !== null) sawCommand = true
    if (graceTimer === null && !sawCommand && runtimeKey in state.activity) {
      graceTimer = setTimeout(() => {
        if (!sawCommand) finish()
      }, COMMAND_START_GRACE_MS)
    }
    const paneOpen = hasPane(state.groups, terminalId)
    if (paneOpen) sawPane = true
    const exited = state.exits[runtimeKey] !== undefined
    if (exited || (sawCommand && foreground === null) || (sawPane && !paneOpen)) finish()
  })
  return stop
}
