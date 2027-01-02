import type {
  LinkedIssue,
  LinkIssueResult,
  LinkedIssueTarget,
  StartIssueWatchResult,
  StopIssueWatchResult,
} from '@shared/types/linked-issue'
import type { IssueServiceChange, IssueServiceRead } from './issue-tracker-service'

export type IssueNotice =
  | { readonly kind: 'read'; readonly read: IssueServiceRead }
  | { readonly kind: 'changed'; readonly change: IssueServiceChange }

type IssueNoticeListener = (notice: IssueNotice) => void
type AgentIssueLinker = (
  sessionId: string,
  target: LinkedIssueTarget,
) => Promise<LinkIssueResult | null>

const noticeListeners = new Set<IssueNoticeListener>()
let agentLinker: AgentIssueLinker | null = null

export function installIssueNoticeListener(listener: IssueNoticeListener) {
  noticeListeners.add(listener)
  return () => {
    noticeListeners.delete(listener)
  }
}

export function reportIssueNotice(notice: IssueNotice) {
  for (const listener of [...noticeListeners]) {
    try {
      listener(notice)
    } catch {
      // Never fail the caller.
    }
  }
}

export function installAgentIssueLinker(linker: AgentIssueLinker) {
  agentLinker = linker
  return () => {
    if (agentLinker === linker) agentLinker = null
  }
}

export function linkAgentCreatedIssue(sessionId: string, target: LinkedIssueTarget) {
  return agentLinker ? agentLinker(sessionId, target) : Promise.resolve(null)
}

/** What the agent's `issue_watch` tool asks of the Session Host's watches of issues. */
export interface AgentIssueWatches {
  readonly start: (sessionId: string, url: string) => Promise<StartIssueWatchResult>
  readonly stop: (sessionId: string, url: string) => Promise<StopIssueWatchResult>
  /** The Session's linked issues that it watches. */
  readonly list: (sessionId: string) => Promise<readonly LinkedIssue[]>
}

let agentIssueWatchSlot: AgentIssueWatches | null = null

/** The Session Host serves the watches of issues the agent's tool starts, stops and lists. */
export function installAgentIssueWatches(next: AgentIssueWatches) {
  agentIssueWatchSlot = next
  return () => {
    if (agentIssueWatchSlot === next) agentIssueWatchSlot = null
  }
}

/** Null in a process that runs no watches. */
export function agentIssueWatches() {
  return agentIssueWatchSlot
}
