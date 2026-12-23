import { matchBy } from '@diegogbrisa/ts-match'
import type {
  LocalSessionCallerIdentity,
  LocalSessionProfileAuthority,
} from '@shared/types/local-session-profile'
import type {
  SessionControlDelegationMutationRequest,
  SessionTargetedControlMutationRequest,
  SessionControlReportMutationRequest,
  SessionExportCancelMutationRequest,
  SessionExportCreateMutationRequest,
} from '@shared/types/session-control'
import { executeSessionDelegationMutation } from './session-delegation-service'
import { cancelSessionExport } from './session-export-cancellation'
import { createSessionExport } from './session-export-creation'
import { organizeSession } from './session-organization-service'
import { withSessionWorktreeActions } from './session-worktree-action-access'
import { submitSessionReport } from './session-report-service'

type ResourceCommand = Extract<
  SessionTargetedControlMutationRequest['command'],
  {
    readonly operation:
      | 'report'
      | 'export-create'
      | 'export-cancel'
      | 'rename'
      | 'archive'
      | 'unarchive'
      | 'handoff'
      | 'worktree-recreate'
      | 'delegation-submit'
      | 'delegation-claim'
      | 'delegation-conflict-acknowledge'
      | 'delegation-dependency'
      | 'delegation-propose-amendment'
      | 'delegation-amend'
      | 'delegation-state'
      | 'delegation-request-revision'
      | 'delegation-accept'
      | 'delegation-reopen'
      | 'delegation-cancel'
      | 'delegation-verify'
  }
>

function executeDelegationCommand(
  input: { readonly callerId: string; readonly caller?: LocalSessionCallerIdentity },
  request: SessionTargetedControlMutationRequest,
  command: SessionControlDelegationMutationRequest['command'],
) {
  return executeSessionDelegationMutation({
    callerId: input.callerId,
    ...(input.caller ? { caller: input.caller } : {}),
    request: { ...request, command } satisfies SessionControlDelegationMutationRequest,
  })
}

export function executeResourceSessionControlCommand(
  input: {
    readonly callerId: string
    readonly caller?: LocalSessionCallerIdentity
    readonly request: SessionTargetedControlMutationRequest
    readonly authority?: LocalSessionProfileAuthority
  },
  command: ResourceCommand,
) {
  const { callerId, request, authority } = input
  return matchBy(command, 'operation')
    .with('report', (command) =>
      submitSessionReport({
        callerId,
        ...(authority ? { authority } : {}),
        request: { ...request, command } satisfies SessionControlReportMutationRequest,
      }),
    )
    .with('export-create', (command) =>
      createSessionExport({
        callerId,
        ...(authority ? { authority } : {}),
        request: { ...request, command } satisfies SessionExportCreateMutationRequest,
      }),
    )
    .with('export-cancel', (command) =>
      cancelSessionExport({
        request: { ...request, command } satisfies SessionExportCancelMutationRequest,
      }),
    )
    .with('rename', 'archive', 'unarchive', 'handoff', (command) =>
      organizeSession({ callerId, request: { ...request, command } }),
    )
    .with('worktree-recreate', (command) =>
      withSessionWorktreeActions((actions) => actions.recreate({ ...request, command })),
    )
    .with(
      'delegation-submit',
      'delegation-claim',
      'delegation-conflict-acknowledge',
      'delegation-dependency',
      'delegation-propose-amendment',
      'delegation-amend',
      'delegation-state',
      'delegation-request-revision',
      'delegation-accept',
      'delegation-reopen',
      'delegation-cancel',
      'delegation-verify',
      (command) => executeDelegationCommand(input, request, command),
    )
    .exhaustive()
}
