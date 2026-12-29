import type { SessionId } from '@shared/types/brand'
import type {
  LinkChangeRequestResult,
  LinkedChangeRequestIdentity,
} from '@shared/types/linked-change-request'
import {
  type LinkedChangeRequestCallFailure,
  useLinkedChangeRequestActions,
} from '@/queries/linked-change-requests'
import { LinkUrlControl } from './LinkUrlControl'

function linkNoun(identity: LinkedChangeRequestIdentity) {
  if (identity.number === null) return 'link'
  if (identity.provider === 'gitlab') return 'merge request'
  return identity.provider === null ? 'link' : 'pull request'
}

function problemOf(result: LinkChangeRequestResult | LinkedChangeRequestCallFailure) {
  if (result.status === 'refused' || result.status === 'failed') return result.message
  if (result.status === 'unchanged') {
    return `This ${linkNoun(result.link.identity)} is already linked to this session.`
  }
  if (result.status === 'dismissed') return 'This session does not take that link back.'
  return null
}

/**
 * "Link a pull request": a pasted address becomes a Linked change request of the Session.
 */
export function LinkChangeRequestControl({
  sessionId,
  noun,
}: {
  readonly sessionId: SessionId
  /** The host's word: "pull request" or "merge request". */
  readonly noun: string
}) {
  const actions = useLinkedChangeRequestActions(sessionId)
  return (
    <LinkUrlControl
      buttonLabel={`Link a ${noun}`}
      placeholder={`Paste a ${noun} address`}
      inputLabel={`${noun.charAt(0).toUpperCase()}${noun.slice(1)} address`}
      emptyError={`Paste the address of a ${noun}.`}
      onLink={async (url) => problemOf(await actions.link({ url }))}
    />
  )
}
