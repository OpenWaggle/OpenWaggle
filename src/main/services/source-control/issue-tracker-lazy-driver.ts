import { SOURCE_CONTROL_PROVIDER_NAMES } from '@shared/types/change-request'
import type {
  IssueCapabilities,
  IssueFailure,
  IssueOutcome,
  IssueTrackerId,
} from '@shared/types/issue-tracker'
import type { IssueTrackerDriver } from '../../ports/issue-tracker-driver'

export interface LazyIssueDriverDeclaration {
  readonly id: IssueTrackerId
  readonly capabilities: IssueCapabilities
}

function trackerName(id: IssueTrackerId) {
  const names: Readonly<Record<string, string>> = SOURCE_CONTROL_PROVIDER_NAMES
  return names[id] ?? id
}

function unavailable(id: IssueTrackerId) {
  const failure: IssueFailure = {
    ok: false,
    code: 'unknown',
    message: `OpenWaggle could not load its ${trackerName(id)} issue support. Reinstall OpenWaggle if this keeps happening.`,
  }
  return failure
}

function missing(id: IssueTrackerId, method: string) {
  const failure: IssueFailure = {
    ok: false,
    code: 'unsupported',
    message: `OpenWaggle's ${trackerName(id)} issue support has no ${method}.`,
  }
  return failure
}

/** Lazily loads an IssueTrackerDriver on first method call while exposing its capabilities immediately. */
export function lazyIssueTrackerDriver(
  declaration: LazyIssueDriverDeclaration,
  load: () => Promise<IssueTrackerDriver>,
) {
  let loading: Promise<IssueTrackerDriver> | null = null
  const { id } = declaration

  function driver() {
    loading ??= load().catch((error: unknown) => {
      loading = null
      throw error
    })
    return loading
  }

  async function call<T>(
    method: string,
    run: (loaded: IssueTrackerDriver) => Promise<IssueOutcome<T>> | undefined,
  ) {
    let loaded: IssueTrackerDriver
    try {
      loaded = await driver()
    } catch {
      return unavailable(id)
    }
    return (await run(loaded)) ?? missing(id, method)
  }

  const proxy: IssueTrackerDriver = {
    id,
    capabilities: declaration.capabilities,
    list: (...args) => call('list', (d) => d.list(...args)),
    detail: (...args) => call('detail', (d) => d.detail(...args)),
    listInvolvingViewer: (...args) =>
      call('host-wide list', (d) => d.listInvolvingViewer?.(...args)),
    comments: (...args) => call('comments', (d) => d.comments?.(...args)),
    permissions: (...args) => call('permissions', (d) => d.permissions?.(...args)),
    create: (...args) => call('creation', (d) => d.create?.(...args)),
    update: (...args) => call('edit', (d) => d.update?.(...args)),
    setState: (...args) => call('state change', (d) => d.setState?.(...args)),
    comment: (...args) => call('comments', (d) => d.comment?.(...args)),
    updateComment: (...args) => call('comment edits', (d) => d.updateComment?.(...args)),
    setLabels: (...args) => call('labels', (d) => d.setLabels?.(...args)),
    labelCandidates: (...args) => call('labels', (d) => d.labelCandidates?.(...args)),
    setAssignees: (...args) => call('assignees', (d) => d.setAssignees?.(...args)),
    assigneeCandidates: (...args) => call('assignees', (d) => d.assigneeCandidates?.(...args)),
    setReaction: (...args) => call('reactions', (d) => d.setReaction?.(...args)),
    templates: (...args) => call('templates', (d) => d.templates?.(...args)),
    image: (...args) => call('image read', (d) => d.image?.(...args)),
  }
  return proxy
}
