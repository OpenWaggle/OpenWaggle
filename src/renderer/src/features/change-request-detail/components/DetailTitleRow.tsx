import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'
import {
  changeRequestNumberText,
  getChangeRequestTerminology,
} from '@shared/utils/source-control-presentation'
import { Pencil, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/shared/ui/Button'
import { DetailEditForm } from './DetailEditForm'
import { canEditRequest } from '../model/detail-actions'

/** Where focus goes as the edit form closes: the title after a save, Edit after a cancel. */
type FocusAfterEdit = 'title' | 'edit' | null

/**
 * The header's first row: the title and number, Edit where the person may edit the request, and
 * Close. Edit turns the title into the title and base branch form in place (story 40); the
 * description is edited on its card in the conversation.
 */
export function DetailTitleRow({
  page,
  onClose,
}: {
  readonly page: ChangeRequestPageDetail
  readonly onClose: () => void
}) {
  const { detail } = page
  const provider = detail.repository.provider
  const noun = getChangeRequestTerminology(provider).singular
  const number = changeRequestNumberText(provider, detail.number)
  const heading = useRef<HTMLHeadingElement>(null)
  const editButton = useRef<HTMLButtonElement>(null)
  const focusAfterEdit = useRef<FocusAfterEdit>(null)
  // While the form is open: the title's height before Edit, which the form keeps at least.
  const [titleHeight, setTitleHeight] = useState<number | null>(null)
  const editing = titleHeight !== null

  useEffect(() => {
    if (editing) return
    const target = focusAfterEdit.current === 'title' ? heading.current : editButton.current
    if (focusAfterEdit.current !== null) target?.focus()
    focusAfterEdit.current = null
  }, [editing])

  const closeEdit = (saved: boolean) => {
    focusAfterEdit.current = saved ? 'title' : 'edit'
    setTitleHeight(null)
  }

  return (
    <div className="flex min-w-0 items-start gap-2">
      {editing ? (
        <DetailEditForm page={page} titleHeight={titleHeight} onClose={closeEdit} />
      ) : (
        <>
          <h2
            ref={heading}
            tabIndex={-1}
            className="line-clamp-3 min-w-0 flex-1 break-words text-sm font-semibold @xl/header:text-base leading-snug text-text-primary focus:outline-none"
            title={detail.title}
          >
            {detail.title} <span className="font-normal text-text-tertiary">{number}</span>
          </h2>
          {canEditRequest(page) ? (
            <Button
              ref={editButton}
              variant="ghost"
              size="icon-sm"
              aria-label="Edit title"
              title="Edit title"
              onClick={() => setTitleHeight(heading.current?.offsetHeight ?? 0)}
            >
              <Pencil className="size-3.5" aria-hidden="true" />
            </Button>
          ) : null}
        </>
      )}
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Back to the list"
        title={`Leave ${noun} ${number} and go back to the list`}
        onClick={onClose}
      >
        <X className="size-4" aria-hidden="true" />
      </Button>
    </div>
  )
}
