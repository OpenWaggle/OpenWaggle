import { registerChangeRequestPageWriteHandler } from './change-request-page-write-handler'
import { hostHandle } from './typed-ipc'

/** Linked change requests are Session Host state; the window relays each request to it. */
export function registerLinkedChangeRequestHandlers() {
  hostHandle('linked-change-requests:list')
  hostHandle('linked-change-requests:summaries')
  hostHandle('linked-change-requests:link')
  hostHandle('linked-change-requests:unlink')
  hostHandle('change-request-watch:start')
  hostHandle('change-request-watch:stop')
  hostHandle('change-request:read')
  hostHandle('change-requests:list')
  hostHandle('change-requests:figure')
  hostHandle('change-requests:review-draft')
  hostHandle('change-requests:work-on')
  hostHandle('change-requests:linked-sessions')
  hostHandle('change-requests:repository-clone')
  registerChangeRequestPageWriteHandler()
}
