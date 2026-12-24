import type { IpcInvokeMethod } from './ipc-api-methods'

/**
 * The Parallel Waggle surface of the preload API (ADR 0100). Group changes arrive on
 * `onSessionHostEvent` as `parallel-waggle-group-changed` payloads.
 */
export interface OpenWaggleParallelWaggleApi {
  // Lineups and the page-wide defaults
  listLineups: IpcInvokeMethod<'parallel-waggle:list-lineups'>
  saveLineup: IpcInvokeMethod<'parallel-waggle:save-lineup'>
  deleteLineup: IpcInvokeMethod<'parallel-waggle:delete-lineup'>
  getParallelWaggleDefaults: IpcInvokeMethod<'parallel-waggle:get-defaults'>
  setParallelWaggleDefaults: IpcInvokeMethod<'parallel-waggle:set-defaults'>
  getDefaultLineups: IpcInvokeMethod<'parallel-waggle:get-default-lineups'>
  setDefaultLineup: IpcInvokeMethod<'parallel-waggle:set-default-lineup'>
  listHeldParallelWaggleSessions: IpcInvokeMethod<'parallel-waggle:list-held-sessions'>
  // Groups
  listParallelWaggleGroups: IpcInvokeMethod<'parallel-waggle:list-groups'>
  getParallelWaggleGroup: IpcInvokeMethod<'parallel-waggle:get-group'>
  createParallelWaggleGroup: IpcInvokeMethod<'parallel-waggle:create-group'>
  askOtherModels: IpcInvokeMethod<'parallel-waggle:ask-other-models'>
  addParallelWaggleAttempt: IpcInvokeMethod<'parallel-waggle:add-attempt'>
  startParallelWaggleFusion: IpcInvokeMethod<'parallel-waggle:start-fusion'>
  keepParallelWaggleMember: IpcInvokeMethod<'parallel-waggle:keep'>
  archiveParallelWaggleGroup: IpcInvokeMethod<'parallel-waggle:archive-group'>
  detachParallelWaggleMember: IpcInvokeMethod<'parallel-waggle:detach-member'>
  retryParallelWaggleAttempt: IpcInvokeMethod<'parallel-waggle:retry-attempt'>
  renameParallelWaggleGroup: IpcInvokeMethod<'parallel-waggle:rename-group'>
}
