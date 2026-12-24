import { invoke } from './electron-transport'

/** Parallel Waggle (ADR 0100): Lineups, the page-wide defaults and the Host-owned groups. */
export const parallelWaggleApi = {
  listLineups: invoke('parallel-waggle:list-lineups'),
  saveLineup: invoke('parallel-waggle:save-lineup'),
  deleteLineup: invoke('parallel-waggle:delete-lineup'),
  getParallelWaggleDefaults: invoke('parallel-waggle:get-defaults'),
  setParallelWaggleDefaults: invoke('parallel-waggle:set-defaults'),
  getDefaultLineups: invoke('parallel-waggle:get-default-lineups'),
  setDefaultLineup: invoke('parallel-waggle:set-default-lineup'),
  listHeldParallelWaggleSessions: invoke('parallel-waggle:list-held-sessions'),
  listParallelWaggleGroups: invoke('parallel-waggle:list-groups'),
  getParallelWaggleGroup: invoke('parallel-waggle:get-group'),
  createParallelWaggleGroup: invoke('parallel-waggle:create-group'),
  askOtherModels: invoke('parallel-waggle:ask-other-models'),
  addParallelWaggleAttempt: invoke('parallel-waggle:add-attempt'),
  startParallelWaggleFusion: invoke('parallel-waggle:start-fusion'),
  keepParallelWaggleMember: invoke('parallel-waggle:keep'),
  archiveParallelWaggleGroup: invoke('parallel-waggle:archive-group'),
  detachParallelWaggleMember: invoke('parallel-waggle:detach-member'),
  retryParallelWaggleAttempt: invoke('parallel-waggle:retry-attempt'),
  renameParallelWaggleGroup: invoke('parallel-waggle:rename-group'),
}
