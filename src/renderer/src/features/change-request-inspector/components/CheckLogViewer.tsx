import type { ChangeRequestCheck } from '@shared/types/change-request-hosted'
import { useQueryClient } from '@tanstack/react-query'
import { X } from 'lucide-react'
import { type KeyboardEvent, useEffect, useRef } from 'react'
import { useChangeRequestCheckLog } from '@/queries/change-request-page-sections'
import { changeRequestPageKeys } from '@/queries/change-request-page-keys'
import { useNow } from '@/shared/hooks/useNow'
import { Button } from '@/shared/ui/Button'
import { PlainTextBlock } from '@/shared/ui/PlainTextBlock'
import { CHECK_LOG_TOGGLE_ATTRIBUTE } from './ChangeRequestCheckRow'
import { ChangeRequestReadFailure } from './ChangeRequestReadFailure'
import { CopyButton } from './CopyButton'
import {
  type InspectorContext,
  linkSiteName,
  ProviderLinkButton,
  providerName,
  TabReading,
} from './inspector-links'

function LogBody({ text }: { readonly text: string }) {
  const scroller = useRef<HTMLDivElement>(null)
  // A log's tail is what failed: open at its end.
  useEffect(() => {
    const element = scroller.current
    if (element !== null) element.scrollTop = element.scrollHeight
  }, [text])
  return (
    <div
      ref={scroller}
      // A scroll region the keyboard can reach and scroll.
      tabIndex={0}
      role="region"
      aria-label="Log"
      className="min-h-0 flex-1 overflow-auto overscroll-contain bg-diff-bg"
    >
      <PlainTextBlock reason="log" className="overflow-visible rounded-none bg-transparent px-4">
        {text}
      </PlainTextBlock>
    </div>
  )
}

function LogContent({
  url,
  check,
  context,
}: {
  readonly url: string
  readonly check: ChangeRequestCheck
  readonly context: InspectorContext
}) {
  const { outcome, readAt } = useChangeRequestCheckLog(url, check.id)
  const queryClient = useQueryClient()
  const now = useNow()
  if (outcome === null) return <TabReading>Reading the log…</TabReading>
  if (!outcome.ok) {
    return (
      <ChangeRequestReadFailure
        failure={outcome}
        subject="log"
        url={check.url ?? url}
        context={context}
        readAt={readAt}
        now={now}
        onRetry={() =>
          void queryClient.invalidateQueries({
            queryKey: changeRequestPageKeys.section(url, 'check-log', {
              section: 'check-log',
              checkId: check.id,
            }),
          })
        }
      />
    )
  }
  const { log, truncated, detail } = outcome.value
  if (log === null) {
    return (
      <p className="px-4 py-3 text-sm text-text-tertiary">
        {detail ?? `${providerName(context.provider, url)} keeps no log for this check.`}
      </p>
    )
  }
  return (
    <>
      {truncated ? (
        <p className="shrink-0 border-b border-border px-4 py-1.5 text-xs text-text-tertiary">
          The last lines of the log. The whole log is on {providerName(context.provider, url)}.
        </p>
      ) : null}
      <LogBody text={log} />
    </>
  )
}

/**
 * One check's redacted log tail, with copy, a link to the whole log on the host, and Close
 * (Escape too), which gives focus back to the check's Log button.
 */
export function CheckLogViewer({
  url,
  check,
  context,
  onClose,
}: {
  readonly url: string
  readonly check: ChangeRequestCheck
  readonly context: InspectorContext
  readonly onClose: () => void
}) {
  const pane = useRef<HTMLDivElement>(null)
  const { outcome } = useChangeRequestCheckLog(url, check.id)
  const log = outcome?.ok === true ? outcome.value.log : null
  const close = () => {
    const panel = pane.current?.closest('[role="tabpanel"]')
    onClose()
    const toggle = panel?.querySelector(`[${CHECK_LOG_TOGGLE_ATTRIBUTE}="${CSS.escape(check.id)}"]`)
    if (toggle instanceof HTMLElement) toggle.focus()
  }
  const closeOnEscape = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape') return
    // The log owns this Escape: the page must not also leave the request.
    event.preventDefault()
    event.stopPropagation()
    close()
  }
  return (
    <section
      ref={pane}
      aria-label={`Log of ${check.name}`}
      className="flex min-h-0 flex-1 flex-col"
      onKeyDown={closeOnEscape}
    >
      <div className="flex h-9 shrink-0 items-center gap-1 border-b border-border pr-1 pl-4">
        <h3
          className="min-w-0 flex-1 truncate text-xs font-semibold text-text-secondary"
          title={check.name}
        >
          {check.name}
        </h3>
        {log === null ? null : <CopyButton text={log} label={`Copy the log of ${check.name}`} />}
        {check.url ? (
          <ProviderLinkButton
            ownerKey={context.ownerKey}
            url={check.url}
            label={`Open the whole log of ${check.name} on ${linkSiteName(context.provider, url, check.url)}`}
          />
        ) : null}
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Close the log"
          title="Close the log"
          onClick={close}
        >
          <X className="size-3.5" aria-hidden="true" />
        </Button>
      </div>
      <LogContent url={url} check={check} context={context} />
    </section>
  )
}
