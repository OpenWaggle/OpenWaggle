/**
 * What of a command needs Local Session revision 41, the usage-limit resume (#735, ADR 0092
 * amendment): Try again now, and the switch that resumes a Run at its usage limit's reset. Both
 * ride on older commands, so only their contents tell.
 */
import type { HostUiV1Request } from '@shared/types/host-ui-protocol'
import type { LocalSessionCommandPayload } from '@shared/types/local-session-protocol'
import { LOCAL_SESSION_USAGE_LIMIT_RESUME_REVISION } from '@shared/types/local-session-protocol-revisions'

/**
 * `settings:update` with `resumeAtUsageLimitReset`: the channel is older, and a revision-40 Host
 * decodes its patch exactly and would refuse the field.
 */
export function usageLimitResumeSettingRevision(
  request: Pick<HostUiV1Request, 'channel' | 'args'>,
) {
  if (request.channel !== 'settings:update') return undefined
  const patch = request.args[0]
  const writesSwitch =
    patch?.kind === 'value' &&
    typeof patch.value === 'object' &&
    patch.value !== null &&
    'resumeAtUsageLimitReset' in patch.value
  return writesSwitch ? LOCAL_SESSION_USAGE_LIMIT_RESUME_REVISION : undefined
}

/** Try again now on a usage-limit pause, a choice a revision-40 Host would refuse. */
function usageLimitTryAgainRevision(payload: LocalSessionCommandPayload) {
  if (payload.contract !== 'session-control-v2') return undefined
  const { command } = payload.request
  const triesAgain =
    command.operation === 'request-respond' &&
    command.response.kind === 'confirm' &&
    command.response.usageLimit?.choice === 'try-again'
  return triesAgain ? LOCAL_SESSION_USAGE_LIMIT_RESUME_REVISION : undefined
}

/** Revision 41 when the command carries either; undefined otherwise. */
export function usageLimitResumeRevision(payload: LocalSessionCommandPayload) {
  return payload.contract === 'host-ui-v1'
    ? usageLimitResumeSettingRevision(payload.request)
    : usageLimitTryAgainRevision(payload)
}
