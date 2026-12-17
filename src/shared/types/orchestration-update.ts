/**
 * What an orchestration update is (ADR 0030, amended 2026-12-14): a Worker's submission, a Run's
 * end-of-turn reply, a Run that failed, was interrupted, ended without a reply or was lost when
 * the Session Host stopped, or a Worker's own request for help. Updates recorded before these
 * kinds existed have none.
 */
export const ORCHESTRATION_UPDATE_KINDS = [
  'submission',
  'reply',
  'run_failed',
  'run_interrupted',
  'run_empty',
  'run_lost',
  'worker_request',
] as const
export type OrchestrationUpdateKind = (typeof ORCHESTRATION_UPDATE_KINDS)[number]
