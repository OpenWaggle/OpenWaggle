import type { ChangeRequestChecks } from '@shared/types/change-request-hosted'
import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'
import { changeRequestNumberText } from '@shared/utils/source-control-presentation'
import { ExternalLink } from 'lucide-react'
import { use, useId, useState } from 'react'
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
import { useChangeRequestWorkOn } from '../hooks/use-change-request-work-on'
import { ACTION_HEIGHT_CLASS, type ActionFold, actionFold } from '../model/action-fold'
import { actionRowOf } from './detail-action-row'
import { CloneAndWorkOnDialog } from './CloneAndWorkOnDialog'
import { DetailFoldedItems } from './DetailFoldedItems'
import { DetailLifecycleMenu } from './DetailLifecycleMenu'
import { DetailMerge } from './DetailMerge'
import { DetailWorkOn, type WorkOnParts } from './DetailWorkOn'

/*
 * The request's actions, in the order the approved mock-up gives them: Work on this (or Open
 * Session and Watch, when a Session links the request), Merge, the link out to the host and the
 * lifecycle menu. Edit sits on the title (`DetailEditForm`) and on the description's card
 * (`DescriptionEditor`). Each control shows only where the host's capabilities and the person's
 * permissions allow it; a write's refusal or failure shows under the row, beside the controls
 * that asked. The row keeps to one line: as it narrows, its buttons give way (`action-fold.ts`).
 */

/** The request on its host: its name, and opening it. */
function useHostLink(page: ChangeRequestPageDetail) {
  const open = useOpenProviderLink('')
  const { detail } = page
  const provider = detail.repository.provider
  const site = providerName(provider, detail.url)
  return {
    site,
    label: `Open ${requestNoun(provider)} ${changeRequestNumberText(provider, detail.number)} on ${site}`,
    open: () => open(detail.url),
  }
}

function OpenOnHost({
  host,
  fold,
}: {
  readonly host: ReturnType<typeof useHostLink>
  readonly fold: ActionFold
}) {
  return (
    <Button
      variant="secondary"
      size="sm"
      aria-label={host.label}
      title={host.label}
      className={cn(ACTION_HEIGHT_CLASS, fold.toMenu)}
      leftIcon={<ExternalLink className="size-3.5" aria-hidden="true" />}
      onClick={host.open}
    >
      <span className={fold.hostLabel}>{host.site}</span>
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

export function DetailActions({
  page,
  headChecks,
}: {
  readonly page: ChangeRequestPageDetail
  /** The checks list the detail already reads, for Watch; null until it answers. */
  readonly headChecks: ChangeRequestChecks | null
}) {
  const detailWrite = useDetailWrite(page.detail.url)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [cloneOpen, setCloneOpen] = useState(false)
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
  const work = useChangeRequestWorkOn(page.detail.url, onNotice)
  const host = useHostLink(page)
  const fold = actionFold(actionRowOf(page, work, host.site))
  const reasonIds = { watch: useId() }
  const [watching, setWatching] = useState(false)
  const watchPending = { value: watching, set: setWatching }
  const parts: WorkOnParts = {
    page,
    work,
    fold,
    onNotice,
    onExplain,
    onOpenClone: () => {
      detailWrite.dismiss()
      setNotice(null)
      setCloneOpen(true)
    },
    reasonIds,
    watchPending,
    headChecks,
  }
  return (
    <div className="mt-2 @container/actions @xl/header:mt-3">
      {/* One line at every width: the fold, not wrapping, makes the room. */}
      <div className="flex min-w-0 items-center gap-1.5">
        <DetailWorkOn parts={parts} />
        <DetailMerge page={page} write={write} fold={fold} />
        <OpenOnHost host={host} fold={fold} />
        <DetailLifecycleMenu
          page={page}
          write={write}
          fold={fold}
          folded={(close) => <DetailFoldedItems parts={parts} host={host} onClose={close} />}
        />
      </div>
      <ActionsNotice write={write} notice={notice} />
      {cloneOpen ? (
        <CloneAndWorkOnDialog
          page={page}
          onClose={() => setCloneOpen(false)}
          onStarted={work.handleStarted}
          onWorkOnRefused={onNotice}
        />
      ) : null}
    </div>
  )
}
