import type { LinkIssueResult, LinkedIssueTarget } from '@shared/types/linked-issue'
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
