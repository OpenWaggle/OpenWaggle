import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'
import { changeRequestNumberText } from '@shared/utils/source-control-presentation'
import { ExternalLink } from 'lucide-react'
import { useState } from 'react'
import {
  providerName,
  requestNoun,
  useOpenProviderLink,
} from '@/features/change-request-inspector/components'
import { Button } from '@/shared/ui/Button'
import { type DetailWrite, useDetailWrite } from '../hooks/use-detail-write'
import { SHORT_COMMIT, writeFailure } from '../model/detail-actions'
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
 * the head moved names the new head and offers to merge that one, once the person has seen it.
 */
function ActionsNotice({
  page,
  write,
  notice,
}: {
  readonly page: ChangeRequestPageDetail
  readonly write: DetailWrite
  readonly notice: string | null
}) {
  const answer = write.answer
  const sentence = notice ?? (answer === null ? null : writeFailure(answer.result))
  const moved = notice === null && answer?.result.status === 'head-moved' ? answer.result : null
  const current = page.detail.headCommit
  const readsNewHead = moved !== null && moved.headCommit !== null && moved.headCommit === current
  return (
    <div role="alert" className="mt-2 empty:hidden">
      {sentence === null ? null : (
        <p className="flex flex-wrap items-center gap-2 text-xs text-error-text">
          <span>{sentence}</span>
          {readsNewHead && current !== null && answer?.action === 'merge' ? (
            <span className="text-text-secondary">
              The header now shows {current.slice(0, SHORT_COMMIT)}. Check it, then merge again.
            </span>
          ) : null}
        </p>
      )}
    </div>
  )
}

export function DetailActions({ page }: { readonly page: ChangeRequestPageDetail }) {
  const detailWrite = useDetailWrite(page.detail.url)
  const [notice, setNotice] = useState<string | null>(null)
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
    setNotice(message)
  }
  return (
    <div className="mt-2 @xl/header:mt-3">
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <DetailWorkOn page={page} onNotice={onNotice} />
        <DetailMerge page={page} write={write} />
        <OpenOnHost page={page} />
        <DetailLifecycleMenu page={page} write={write} />
      </div>
      <ActionsNotice page={page} write={write} notice={notice} />
    </div>
  )
}
