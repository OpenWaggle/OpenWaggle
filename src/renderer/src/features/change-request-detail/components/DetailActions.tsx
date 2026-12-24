import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'
import { changeRequestNumberText } from '@shared/utils/source-control-presentation'
import { ExternalLink } from 'lucide-react'
import {
  providerName,
  requestNoun,
  useOpenProviderLink,
} from '@/features/change-request-inspector/components'
import { Button } from '@/shared/ui/Button'

/*
 * The request's actions, in the order the approved mock-up gives them: Work on this, Merge, the
 * link out to the host, the lifecycle menu and Edit. The writes are not in this build yet, so
 * their places render nothing; each one joins here, in its place, when its hook lands:
 *
 * - Work on this (story 44): the "work on this" channel; refused for a repository that is no
 *   project here (`projectPath` null), with the reason in its title.
 * - Merge (story 32): the write channel's `merge` with the head the person saw, and its method.
 * - Lifecycle menu (story 31): ready or draft, close or reopen, update branch, auto-merge,
 *   delete branch, each where `permissions.actions` and `capabilities.actions` allow it.
 * - Edit (story 40): title, description, base, labels and reviewers.
 */

/** A write's place: nothing until its hook lands, so no control does nothing. */
function PendingWrite(_props: {
  readonly action: 'work-on-this' | 'merge' | 'lifecycle' | 'edit'
}) {
  return null
}

function OpenOnHost({ page }: { readonly page: ChangeRequestPageDetail }) {
  const open = useOpenProviderLink('')
  const { detail } = page
  const provider = detail.repository.provider
  const site = providerName(provider, detail.url)
  const label = `Open ${requestNoun(provider)} ${changeRequestNumberText(provider, detail.number)} on ${site}`
  return (
    <Button
      variant="secondary"
      size="sm"
      aria-label={label}
      title={label}
      leftIcon={<ExternalLink className="size-3.5" aria-hidden="true" />}
      onClick={() => open(detail.url)}
    >
      {site}
    </Button>
  )
}

export function DetailActions({ page }: { readonly page: ChangeRequestPageDetail }) {
  return (
    <div className="mt-3 flex min-w-0 flex-wrap items-center gap-1.5">
      <PendingWrite action="work-on-this" />
      <PendingWrite action="merge" />
      <OpenOnHost page={page} />
      <PendingWrite action="lifecycle" />
      <PendingWrite action="edit" />
    </div>
  )
}
