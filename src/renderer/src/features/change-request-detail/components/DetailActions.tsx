import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'
import { changeRequestNumberText } from '@shared/utils/source-control-presentation'
import { ExternalLink } from 'lucide-react'
import { use, useState } from 'react'
import {
  providerName,
  requestNoun,
  useOpenProviderLink,
} from '@/features/change-request-inspector/components'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { type DetailWrite, useDetailWrite } from '../hooks/use-detail-write'
import { ShownCodePinContext } from '../hooks/shown-code-pin'
import { answerSentence, newCommitsSeen } from '../model/detail-actions'
import { DetailLifecycleMenu } from './DetailLifecycleMenu'
import { DetailMerge } from './DetailMerge'
import { DetailWorkOn } from './DetailWorkOn'

/*
 * The request's actions, in the order the approved mock-up gives them: Work on this (or Open
 * Session and Watch, when a Session links the request), Merge, the link out to the host and the
 * lifecycle menu. Edit sits on the title (`DetailEditForm`) and on the description's card
 * (`DescriptionEditor`). Each control shows only where the host's capabilities and the person's
 * permissions allow it; a write's refusal or failure shows under the row, beside the controls
 * that asked.
 */

function OpenOnHost({ page }: { readonly page: ChangeRequestPageDetail }) {
  const open = useOpenProviderLink('')
  const { detail } = page
  const provider = detail.repository.provider
  const site = providerName(provider, detail.url)
  const beside = detail.state === 'open' || detail.state === 'draft'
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
      {/*
       * Its icon alone on a narrow detail beside Work on this and Merge, so the actions keep to
       * one row; the accessible name stays. A merged or closed request has the room for the word.
       */}
      <span className={beside ? '@max-xl/header:hidden' : undefined}>{site}</span>
    </Button>
  )
}

/**
 * What the last write or "Work on this" answered, when it needs saying. A merge refused because
 * the head moved names the new head, and goes once the Code tab shows the new commits; the next
 * write from the header clears it too (`useDetailWrite`).
 */
function ActionsNotice({
  write,
  notice,
}: {
  readonly write: DetailWrite
  readonly notice: Notice | null
}) {
  const shownPin = use(ShownCodePinContext).pin
  const answer =
    write.answer === null || newCommitsSeen(write.answer, shownPin) ? null : write.answer
  const sentence = answer === null ? null : answerSentence(answer)
  const shown: Notice | null =
    notice ?? (sentence === null ? null : { message: sentence, refusal: true })
  return (
    <div role="alert" className="mt-2 empty:hidden">
      {shown === null ? null : (
        <p className={cn('text-xs', shown.refusal ? 'text-error-text' : 'text-text-secondary')}>
          {shown.message}
        </p>
      )}
    </div>
  )
}

/** A sentence under the actions: a refusal, or why an action is off when the person asks. */
interface Notice {
  readonly message: string
  readonly refusal: boolean
}

export function DetailActions({ page }: { readonly page: ChangeRequestPageDetail }) {
  const detailWrite = useDetailWrite(page.detail.url)
  const [notice, setNotice] = useState<Notice | null>(null)
  /* One sentence at a time: a new write clears the last notice, and a notice the last answer. */
  const write: DetailWrite = {
    ...detailWrite,
    run: (next) => {
      setNotice(null)
      return detailWrite.run(next)
    },
  }
  const onNotice = (message: string | null) => {
    detailWrite.dismiss()
    setNotice(message === null ? null : { message, refusal: true })
  }
  const onExplain = (message: string) => {
    detailWrite.dismiss()
    setNotice({ message, refusal: false })
  }
  return (
    <div className="mt-2 @xl/header:mt-3">
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <DetailWorkOn page={page} onNotice={onNotice} onExplain={onExplain} />
        <DetailMerge page={page} write={write} />
        <OpenOnHost page={page} />
        <DetailLifecycleMenu page={page} write={write} />
      </div>
      <ActionsNotice write={write} notice={notice} />
    </div>
  )
}
