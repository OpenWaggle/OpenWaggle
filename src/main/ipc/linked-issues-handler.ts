import { hostHandle } from './typed-ipc'

/** Linked issues and Issues page channels are Session Host state; the window relays each request. */
export function registerLinkedIssuesHandlers() {
  hostHandle('linked-issues:list')
  hostHandle('linked-issues:summaries')
  hostHandle('linked-issues:link')
  hostHandle('linked-issues:unlink')
  hostHandle('issue:read')
  hostHandle('issues:list')
  hostHandle('issues:write')
  hostHandle('issues:create')
  hostHandle('issues:templates')
  hostHandle('issues:linked-sessions')
  hostHandle('issues:work-on')
}
