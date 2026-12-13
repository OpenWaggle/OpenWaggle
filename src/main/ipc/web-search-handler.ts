import { hostHandle } from './typed-ipc'

/**
 * Settings > Web search keys (ADR 0077), relayed to the Session Host, which reads them when a Run
 * starts and is the one process that writes them (ADR 0079).
 */
export function registerWebSearchHandlers() {
  hostHandle('web-search:list-keys')
  hostHandle('web-search:save-key')
  hostHandle('web-search:remove-key')
}
