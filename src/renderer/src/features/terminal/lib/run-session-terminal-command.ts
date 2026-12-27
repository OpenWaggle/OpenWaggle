import { showWorkspaceSideTerminal } from '@/shell/workspace-panel-actions'
import { useActionOutputViewStore } from '../state/action-output-view-store'
import { useTerminalStore } from '../state/terminal-store'
import type { TerminalState } from '../state/terminal-store-types'
import {
  findReusableIdlePane,
  RECENT_COMMAND_SETTLE_MS,
  resetSessionTerminalReuseForTests,
  trackSessionCommandDispatch,
} from './session-terminal-reuse'
import {
  rememberTerminalLayoutFocus,
  resolveTerminalCommandLayoutOwner,
} from './terminal-focus-location'
import { terminalInputDispatcher } from './terminal-input-dispatcher'
import { runtimeKeyOf } from './terminal-owner'

export {
  RECENT_COMMAND_SETTLE_MS,
  resetSessionTerminalReuseForTests as resetRecentSessionTerminalCommandsForTests,
}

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
      if (enqueueResult.status !== 'accepted') {
        reusable.client.release()
        return null
      }
      revealTerminalLayout(input.ownerKey, layoutOwnerKey)
      store.setActiveTab(layoutOwnerKey, reusable.tabId)
      store.setActivePane(layoutOwnerKey, reusable.tabId, reusable.terminalId)
      trackSessionCommandDispatch(
        input.ownerKey,
        reusable.terminalId,
        input.submit,
        reusable.client,
      )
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
  if (enqueueResult.status !== 'accepted') {
    client.release()
    store.closePane(layoutOwnerKey, terminalId)
    return null
  }
  trackSessionCommandDispatch(input.ownerKey, terminalId, input.submit, client)
  focusMountedTerminalPane(terminalId)
  return terminalId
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
