import type { ChangeRequestLabelCandidate } from '@shared/types/change-request-conversation'
import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'
import {
  changeRequestNumberText,
  getChangeRequestTerminology,
} from '@shared/utils/source-control-presentation'
import { useState } from 'react'
import { useChangeRequestLabelCandidates } from '@/queries/change-request-page-sections'
import { useChangeRequestWrite } from '@/queries/change-request-page-writes'
import { Popover } from '@/shared/ui/Popover'
import { writeFailure } from '../model/detail-actions'
import {
  PickerButton,
  PickerNote,
  PickerOption,
  PickerPanel,
  PickerReadState,
  withMember,
} from './picker-parts'

/* Story 40: the repository's labels, each applied to the request or not, one toggle at a time. */

/** A host colour is six hex digits; anything else draws no dot. */
const HEX_COLOUR = /^[0-9a-f]{6}$/iu

/** The label's own colour, from the host's data; the only inline style of the picker. */
function LabelDot({ color }: { readonly color: string | undefined }) {
  if (color === undefined || !HEX_COLOUR.test(color)) return null
  return (
    <span
      aria-hidden="true"
      className="size-2.5 shrink-0 rounded-full border border-border"
      style={{ backgroundColor: `#${color}` }}
    />
  )
}

function LabelOptions({ url }: { readonly url: string }) {
  const { outcome } = useChangeRequestLabelCandidates(url)
  const { write } = useChangeRequestWrite(url)
  const [filter, setFilter] = useState('')
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set())
  const [failure, setFailure] = useState<string | null>(null)

  const toggle = async (label: ChangeRequestLabelCandidate) => {
    setPending((current) => withMember(current, label.name, true))
    setFailure(null)
    const result = await write({
      action: 'set-labels',
      labels: [label.name],
      applied: !label.applied,
    })
    setPending((current) => withMember(current, label.name, false))
    setFailure(writeFailure(result))
  }

  const wanted = filter.trim().toLowerCase()
  const candidates = outcome?.ok === true ? outcome.value.candidates : []
  const shown = candidates.filter((label) => label.name.toLowerCase().includes(wanted))
  return (
    <PickerPanel
      filter={{ label: 'Filter labels', value: filter, onChange: setFilter }}
      failure={failure}
    >
      <PickerReadState
        outcome={outcome}
        loading="Loading labels"
        empty="This repository has no labels."
      />
      {candidates.length > 0 && shown.length === 0 ? (
        <PickerNote>No label matches “{filter.trim()}”.</PickerNote>
      ) : null}
      <ul aria-label="Labels">
        {shown.map((label) => (
          <PickerOption
            key={label.name}
            checked={label.applied}
            pending={pending.has(label.name)}
            title={label.description ?? label.name}
            onToggle={() => void toggle(label)}
          >
            <LabelDot color={label.color} />
            <span className="min-w-0 flex-1 truncate">{label.name}</span>
          </PickerOption>
        ))}
      </ul>
      {outcome?.ok === true && outcome.value.truncated ? (
        <PickerNote>The host sent only the first {candidates.length} labels.</PickerNote>
      ) : null}
    </PickerPanel>
  )
}

/** The Labels row's pencil and its picker. */
export function LabelPicker({ page }: { readonly page: ChangeRequestPageDetail }) {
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
      ariaLabel={`Labels of ${noun} ${number}`}
      trigger={({ toggle }) => <PickerButton label="Edit labels" onClick={toggle} />}
    >
      <LabelOptions url={detail.url} />
    </Popover>
  )
}
