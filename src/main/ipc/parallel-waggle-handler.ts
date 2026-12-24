import { hostHandle } from './typed-ipc'

/**
 * Parallel Waggle (ADR 0100): Lineups and the page-wide defaults are Pi files on the Session
 * Host's disk (ADR 0079), and the group of peer root Sessions is the Host's; the window relays
 * every channel.
 */
export function registerParallelWaggleHandlers() {
  hostHandle('parallel-waggle:list-lineups')
  hostHandle('parallel-waggle:save-lineup')
  hostHandle('parallel-waggle:delete-lineup')
  hostHandle('parallel-waggle:get-defaults')
  hostHandle('parallel-waggle:set-defaults')
  hostHandle('parallel-waggle:get-default-lineups')
  hostHandle('parallel-waggle:set-default-lineup')
  hostHandle('parallel-waggle:list-held-sessions')
  hostHandle('parallel-waggle:list-groups')
  hostHandle('parallel-waggle:get-group')
  hostHandle('parallel-waggle:create-group')
  hostHandle('parallel-waggle:ask-other-models')
  hostHandle('parallel-waggle:add-attempt')
  hostHandle('parallel-waggle:start-fusion')
  hostHandle('parallel-waggle:keep')
  hostHandle('parallel-waggle:archive-group')
  hostHandle('parallel-waggle:detach-member')
  hostHandle('parallel-waggle:retry-attempt')
  hostHandle('parallel-waggle:rename-group')
}
