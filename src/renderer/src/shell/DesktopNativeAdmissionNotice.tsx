import { AlertTriangle, CheckCircle2 } from 'lucide-react'
import { type MouseEvent, useEffect, useId, useRef } from 'react'
import { Button } from '@/shared/ui/Button'
import {
  type DesktopNativeAdmissionNotice as Notice,
  useDesktopNativeAdmissionStore,
} from './desktop-native-admission-store'
import { FloatingNoticeCard } from './FloatingNoticeCard'

const NOT_RECOVERABLE_MESSAGE = 'Desktop tools are paused and cannot be recovered from this window.'
const UNREADABLE_MESSAGE =
  'Could not read desktop ownership status. Native actions may be unavailable; try reopening OpenWaggle.'
const RECOVERED_MESSAGE =
  'Desktop tools recovered. Terminals, browser previews, and archiving are available again.'

/**
 * Persistent notice for quarantined desktop tools with the user-attested recovery (ADR 0049).
 * It cannot be dismissed while quarantined: it is the only way to lift the quarantine.
 */
export function DesktopNativeAdmissionNotice() {
  const notice = useDesktopNativeAdmissionStore((state) => state.notice)
  const recover = useDesktopNativeAdmissionStore((state) => state.recover)
  const dismiss = useDesktopNativeAdmissionStore((state) => state.dismiss)
  const { regionRef, dismissRef, trackRecoverFocus } = useNoticeFocus(notice)
  const failureId = useId()

  function chooseRecover(event: MouseEvent<HTMLButtonElement>) {
    trackRecoverFocus(event.currentTarget)
    recover()
  }

  if (notice.kind === 'hidden') return null
  const quarantined = notice.kind === 'quarantined' ? notice : null
  const recovered = notice.kind === 'recovered'
  const Icon = recovered ? CheckCircle2 : AlertTriangle

  return (
    <FloatingNoticeCard
      label="Desktop tools status"
      tone={recovered ? 'success' : 'error'}
      icon={<Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />}
      describedBy={quarantined?.failure ? failureId : null}
      focusRef={regionRef}
      {...(quarantined
        ? {}
        : {
            close: {
              onClose: dismiss,
              label: 'Dismiss desktop tools notice',
              ref: dismissRef,
            },
          })}
      action={
        quarantined?.recoverable ? (
          <Button
            variant="danger"
            size="sm"
            aria-disabled={quarantined.recovering}
            aria-busy={quarantined.recovering}
            className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
            onClick={chooseRecover}
          >
            {quarantined.recovering ? 'Recovering…' : 'Recover desktop tools'}
          </Button>
        ) : null
      }
    >
      <p className="break-words">{noticeMessage(notice)}</p>
      {quarantined?.failure ? (
        <p id={failureId} role="alert" className="break-words font-medium">
          {quarantined.failure}
        </p>
      ) : null}
    </FloatingNoticeCard>
  )
}

function noticeMessage(notice: Exclude<Notice, { kind: 'hidden' }>) {
  if (notice.kind === 'recovered') return RECOVERED_MESSAGE
  if (notice.kind === 'unreadable') return UNREADABLE_MESSAGE
  return notice.recoverable ? notice.issue : NOT_RECOVERABLE_MESSAGE
}

/** Keep keyboard focus in the notice only when an outcome removes the Recover button that had it. */
function useNoticeFocus(notice: Notice) {
  const regionRef = useRef<HTMLElement>(null)
  const dismissRef = useRef<HTMLButtonElement>(null)
  const actionHadFocus = useRef(false)
  const actionGone =
    notice.kind === 'recovered' || (notice.kind === 'quarantined' && !notice.recoverable)

  useEffect(() => {
    if (!actionGone || !actionHadFocus.current) return
    actionHadFocus.current = false
    if (document.activeElement !== document.body) return
    const target = dismissRef.current ?? regionRef.current
    target?.focus()
  }, [actionGone])

  return {
    regionRef,
    dismissRef,
    trackRecoverFocus: (button: HTMLButtonElement) => {
      actionHadFocus.current = document.activeElement === button
    },
  }
}
