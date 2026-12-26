import type { ChangeRequestReviewerCandidate } from '@shared/types/change-request-conversation'
import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'
import {
  changeRequestNumberText,
  getChangeRequestTerminology,
} from '@shared/utils/source-control-presentation'
import { Users } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { useChangeRequestReviewerCandidates } from '@/queries/change-request-page-sections'
import { useChangeRequestWrite } from '@/queries/change-request-page-writes'
import { Popover } from '@/shared/ui/Popover'
import { MENU_SECTION_LABEL_CLASS } from '@/shared/ui/menu-styles'
import { Initial } from './detail-parts'
import { writeFailure } from '../model/detail-actions'
import {
  PickerButton,
  PickerNote,
  PickerOption,
  PickerPanel,
  PickerReadState,
  withMember,
} from './picker-parts'

/* Story 40: people and teams who can review, searched on the host, asked or unasked one at a time. */

/** How long typing rests before the host is searched. */
const SEARCH_DELAY_MS = 250

/** The search as the host is asked it: what was typed once typing rests, or null for none. */
function useSettledSearch(typed: string) {
  const [settled, setSettled] = useState<string | null>(null)
  useEffect(() => {
    const query = typed.trim()
    const timer = setTimeout(() => setSettled(query === '' ? null : query), SEARCH_DELAY_MS)
    return () => clearTimeout(timer)
  }, [typed])
  return settled
}

/**
 * The candidates for what was typed. A new search keeps the last answer on screen until its own
 * arrives, so the list does not blink at each search.
 */
function useCandidateSearch(url: string, typed: string) {
  const search = useSettledSearch(typed)
  const read = useChangeRequestReviewerCandidates(url, search).outcome
  const [lastRead, setLastRead] = useState(read)
  if (read !== null && read !== lastRead) setLastRead(read)
  return { search, outcome: read ?? lastRead }
}

function CandidateGroup({
  name,
  candidates,
  pending,
  onToggle,
}: {
  readonly name: string
  readonly candidates: readonly ChangeRequestReviewerCandidate[]
  readonly pending: ReadonlySet<string>
  readonly onToggle: (candidate: ChangeRequestReviewerCandidate) => void
}) {
  const headingId = useId()
  if (candidates.length === 0) return null
  return (
    <div>
      <p id={headingId} className={MENU_SECTION_LABEL_CLASS}>
        {name}
      </p>
      <ul aria-labelledby={headingId}>
        {candidates.map((candidate) => (
          <PickerOption
            key={candidate.id}
            checked={candidate.requested}
            pending={pending.has(candidate.id)}
            title={candidate.name ? `${candidate.login} (${candidate.name})` : candidate.login}
            onToggle={() => onToggle(candidate)}
          >
            {candidate.kind === 'team' ? (
              <Users className="size-3.5 shrink-0 text-text-tertiary" aria-hidden="true" />
            ) : (
              <Initial login={candidate.login} />
            )}
            <span className="min-w-0 truncate">{candidate.login}</span>
            {candidate.name ? (
              <span className="min-w-0 flex-1 truncate text-text-tertiary">{candidate.name}</span>
            ) : (
              <span className="flex-1" />
            )}
          </PickerOption>
        ))}
      </ul>
    </div>
  )
}

function ReviewerOptions({ url }: { readonly url: string }) {
  const [typed, setTyped] = useState('')
  const { search, outcome } = useCandidateSearch(url, typed)
  const { write } = useChangeRequestWrite(url)
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set())
  const [failure, setFailure] = useState<string | null>(null)

  const toggle = async (candidate: ChangeRequestReviewerCandidate) => {
    setPending((current) => withMember(current, candidate.id, true))
    setFailure(null)
    const result = await write({
      action: 'set-reviewers',
      reviewers: [{ id: candidate.id, kind: candidate.kind }],
      requested: !candidate.requested,
    })
    setPending((current) => withMember(current, candidate.id, false))
    setFailure(writeFailure(result))
  }

  const candidates = outcome?.ok === true ? outcome.value.candidates : []
  const onToggle = (candidate: ChangeRequestReviewerCandidate) => void toggle(candidate)
  return (
    <PickerPanel
      filter={{ label: 'Search people and teams', value: typed, onChange: setTyped }}
      failure={failure}
    >
      <PickerReadState
        outcome={outcome}
        loading="Searching"
        empty={
          search === null ? 'No one can be asked for a review here.' : `No one matches “${search}”.`
        }
      />
      <CandidateGroup
        name="People"
        candidates={candidates.filter((candidate) => candidate.kind === 'user')}
        pending={pending}
        onToggle={onToggle}
      />
      <CandidateGroup
        name="Teams"
        candidates={candidates.filter((candidate) => candidate.kind === 'team')}
        pending={pending}
        onToggle={onToggle}
      />
      {outcome?.ok === true && outcome.value.truncated ? (
        <PickerNote>More match. Type more of a name to narrow the list.</PickerNote>
      ) : null}
    </PickerPanel>
  )
}

/** The Reviewers row's pencil and its picker. */
export function ReviewerPicker({ page }: { readonly page: ChangeRequestPageDetail }) {
  const [open, setOpen] = useState(false)
  const { detail } = page
  const provider = detail.repository.provider
  const noun = getChangeRequestTerminology(provider).singular
  const number = changeRequestNumberText(provider, detail.number)
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      placement="bottom-end"
      role="dialog"
      escapeClipping
      ariaLabel={`Reviewers of ${noun} ${number}`}
      trigger={({ toggle }) => <PickerButton label="Edit reviewers" onClick={toggle} />}
    >
      <ReviewerOptions url={detail.url} />
    </Popover>
  )
}
