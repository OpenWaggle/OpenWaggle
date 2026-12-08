import { TERMINAL } from '@shared/constants/resource-limits'
import type { TerminalAttachResult } from '@shared/types/terminal'
import { retainTerminalHistorySuffix } from './terminal-history-retention'
import type { TerminalOpenDecision } from './terminal-open-semantics'
import type { TerminalRecord } from './terminal-records'
import { coldTerminalReplay } from './terminal-replay'

/** History a snapshot replays, within the scrollback limits. */
export function clampReplay(history: string) {
  return retainTerminalHistorySuffix(
    history,
    TERMINAL.MAX_SCROLLBACK_LINES,
    TERMINAL.MAX_SCROLLBACK_BYTES,
  ).text
}

export /** What an attach-only open answers when no shell runs: the scrollback, and the shell ended. */
function endedSnapshot(record: TerminalRecord | undefined, persisted: string) {
  const result: TerminalAttachResult = {
    history: clampReplay(coldTerminalReplay(persisted)),
    outputBytes: 0,
    outputGeneration: record?.outputGeneration ?? 0,
    readiness: null,
    pendingInputBytes: 0,
    running: false,
    ...(record?.exitCode === null || record?.exitCode === undefined
      ? {}
      : { exitCode: record.exitCode }),
    processName: null,
    ports: [],
    projectActionPending: false,
  }
  return result
}

export function missingCwdSnapshot(
  record: TerminalRecord | undefined,
  decision: Extract<TerminalOpenDecision, { readonly kind: 'cwd-missing' }>,
) {
  const activity = record?.activity
  const portPreviews = activity?.portPreviews ?? []
  // The decision is made before shutdown. Re-read the live record after its
  // resource/public drain so final PTY output is included in this snapshot.
  const persisted = record?.scrollback.toString() ?? decision.persisted
  const result: TerminalAttachResult = {
    history: clampReplay(coldTerminalReplay(persisted)),
    outputBytes: 0,
    outputGeneration: record?.outputGeneration ?? 0,
    readiness: null,
    pendingInputBytes: 0,
    running: false,
    cwdMissing: true,
    processName: activity?.processName ?? null,
    ports: activity?.ports ?? [],
    ...(portPreviews.length === 0 ? {} : { portPreviews }),
    projectActionPending: Boolean(record?.projectAction),
  }
  return result
}
