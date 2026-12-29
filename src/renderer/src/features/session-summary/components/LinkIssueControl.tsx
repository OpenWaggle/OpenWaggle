import type { SessionId } from '@shared/types/brand'
import type { LinkIssueResult } from '@shared/types/linked-issue'
import { type LinkedIssueCallFailure, useLinkedIssueActions } from '@/queries/linked-issues'
import { LinkUrlControl } from './LinkUrlControl'

function problemOf(result: LinkIssueResult | LinkedIssueCallFailure) {
  if (result.status === 'refused' || result.status === 'failed') return result.message
  if (result.status === 'unchanged') return 'This issue is already linked to this session.'
  if (result.status === 'dismissed') return 'This session does not take that issue link back.'
  return null
}

export function LinkIssueControl({ sessionId }: { readonly sessionId: SessionId }) {
  const actions = useLinkedIssueActions(sessionId)
  return (
    <LinkUrlControl
      buttonLabel="Link an issue"
      placeholder="Paste an issue address"
      inputLabel="Issue address"
      emptyError="Paste the address of an issue."
      onLink={async (url) => problemOf(await actions.link({ url }))}
    />
  )
}
