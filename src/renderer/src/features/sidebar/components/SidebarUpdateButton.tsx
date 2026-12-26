import { matchBy } from '@openwaggle/ts-match'
import { ArrowDown, CircleArrowUp, Clock, Loader2, TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import { api } from '@/shared/lib/ipc'
import { cn } from '@/shared/lib/cn'
import { createRendererLogger } from '@/shared/lib/logger'
import { Button } from '@/shared/ui/Button'
import { Popover } from '@/shared/ui/Popover'
import { useUpdateIndicator } from '../hooks/useUpdateIndicator'
import type { UpdateIndicator, UpdateIndicatorKind } from '../lib/update-indicator'

const logger = createRendererLogger('updater')

const PERCENT_MAX = 100
const RING_SIZE = 22
const RING_CENTER = RING_SIZE / 2
const RING_RADIUS = 9.5
const RING_STROKE_WIDTH = 1.6
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS
/** The badge stays one or two characters wide. */
const RUN_BADGE_MAX = 9

/*
 * Every surface is opaque. The update notice used to be a toast tinted at 8% alpha with no blur,
 * so whatever sat behind it read through. Tints mix into the sidebar's own ground instead.
 */
const KIND_CLASS: Record<UpdateIndicatorKind, string> = {
  downloading: 'text-text-secondary hover:bg-bg-hover hover:text-text-primary',
  installing: 'text-text-secondary hover:bg-bg-hover hover:text-text-primary',
  // The one state that asks for something, so the only filled one.
  ready: 'bg-accent-fill text-on-accent shadow-sm hover:brightness-110',
  waiting:
    'border border-success/35 bg-[color-mix(in_oklab,var(--color-bg-secondary)_84%,var(--color-success)_16%)] text-success hover:brightness-110',
  failed:
    'border border-error/40 bg-[color-mix(in_oklab,var(--color-bg-secondary)_84%,var(--color-error)_16%)] text-error-text hover:brightness-110',
}

function DownloadRing({ percent }: { readonly percent: number | null }) {
  const progress = percent ?? 0
  return (
    <span className="relative grid size-5.5 place-items-center">
      <svg
        aria-hidden="true"
        width={RING_SIZE}
        height={RING_SIZE}
        viewBox={`0 0 ${String(RING_SIZE)} ${String(RING_SIZE)}`}
        className="absolute inset-0 -rotate-90"
      >
        <circle
          cx={RING_CENTER}
          cy={RING_CENTER}
          r={RING_RADIUS}
          fill="none"
          stroke="color-mix(in oklab, var(--color-text-muted) 24%, transparent)"
          strokeWidth={RING_STROKE_WIDTH}
        />
        <circle
          cx={RING_CENTER}
          cy={RING_CENTER}
          r={RING_RADIUS}
          fill="none"
          stroke="var(--color-accent)"
          strokeWidth={RING_STROKE_WIDTH}
          strokeLinecap="round"
          strokeDasharray={RING_CIRCUMFERENCE}
          strokeDashoffset={RING_CIRCUMFERENCE * (1 - progress / PERCENT_MAX)}
          className="transition-[stroke-dashoffset] duration-300 ease-out motion-reduce:transition-none"
        />
      </svg>
      <ArrowDown aria-hidden="true" className="size-3" />
    </span>
  )
}

function UpdateGlyph({ indicator }: { readonly indicator: UpdateIndicator }) {
  return matchBy(indicator, 'kind')
    .with('downloading', (downloading) => <DownloadRing percent={downloading.percent} />)
    .with('ready', () => <CircleArrowUp aria-hidden="true" className="size-3.5" />)
    .with('waiting', () => <Clock aria-hidden="true" className="size-3.5" />)
    .with('failed', () => <TriangleAlert aria-hidden="true" className="size-3.5" />)
    .with('installing', () => (
      <Loader2 aria-hidden="true" className="size-3.5 animate-spin motion-reduce:animate-none" />
    ))
    .exhaustive()
}

function runInstall(install: 'install' | 'install-now') {
  const call = install === 'install-now' ? api.installUpdateNow() : api.installUpdate()
  call.catch((err: unknown) => {
    logger.warn('Failed to install update', { error: String(err) })
  })
}

function UpdateDetails({
  indicator,
  onClose,
}: {
  readonly indicator: UpdateIndicator
  readonly onClose: () => void
}) {
  const action = 'action' in indicator ? indicator.action : null
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2 text-xs font-medium text-text-primary">
        <span
          className={cn(
            'grid shrink-0 place-items-center',
            indicator.kind === 'ready' && 'text-accent',
            indicator.kind === 'waiting' && 'text-success',
            indicator.kind === 'failed' && 'text-error-text',
          )}
        >
          <UpdateGlyph indicator={indicator} />
        </span>
        <span className="min-w-0 break-words">{indicator.title}</span>
      </div>
      <p className="break-words text-xs text-text-tertiary">{indicator.body}</p>
      {indicator.kind === 'downloading' && indicator.percent !== null ? (
        <div
          role="progressbar"
          aria-label="Update download"
          aria-valuemin={0}
          aria-valuemax={PERCENT_MAX}
          aria-valuenow={indicator.percent}
          className="mt-1.5 h-1 overflow-hidden rounded-full bg-bg-active"
        >
          <div
            className="h-full bg-accent-fill"
            style={{ width: `${String(indicator.percent)}%` }}
          />
        </div>
      ) : null}
      {action ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {action.dismissLabel ? (
            <Button variant="secondary" size="xs" onClick={onClose}>
              {action.dismissLabel}
            </Button>
          ) : null}
          <Button
            variant={action.install === 'install-now' ? 'danger' : 'primary'}
            size="xs"
            onClick={() => {
              runInstall(action.install)
              onClose()
            }}
          >
            {action.label}
          </Button>
          {action.note ? <span className="text-xs text-text-tertiary">{action.note}</span> : null}
        </div>
      ) : null}
    </div>
  )
}

function chipTooltip(indicator: UpdateIndicator) {
  return indicator.kind === 'downloading' && indicator.percent !== null
    ? `${indicator.label} · ${String(indicator.percent)}%`
    : indicator.label
}

function UpdateChip({ indicator }: { readonly indicator: UpdateIndicator }) {
  /*
   * Open for one state only, so the popover closes when the update moves on. The trigger stays
   * mounted across states, so closing returns focus to it instead of to the page body.
   */
  const [openKind, setOpenKind] = useState<UpdateIndicatorKind | null>(null)
  // Forget a popover the update moved past, so it cannot reopen itself if that state returns.
  if (openKind !== null && openKind !== indicator.kind) setOpenKind(null)
  const open = openKind === indicator.kind
  const setOpen = (next: boolean) => setOpenKind(next ? indicator.kind : null)
  const runs = indicator.kind === 'waiting' ? indicator.runs : null
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      placement="top-end"
      escapeClipping
      role="dialog"
      ariaLabel={indicator.title}
      className="w-72 p-3 shadow-xl"
      trigger={
        <Button
          variant="unstyled"
          type="button"
          aria-label={indicator.label}
          title={chipTooltip(indicator)}
          data-qa="sidebar-update"
          data-update-state={indicator.kind}
          onClick={() => setOpen(!open)}
          className={cn(
            'relative grid size-7.5 shrink-0 cursor-pointer place-items-center rounded-md transition-colors',
            KIND_CLASS[indicator.kind],
          )}
        >
          <UpdateGlyph indicator={indicator} />
          {runs === null ? null : (
            <span
              aria-hidden="true"
              className="absolute -top-1 -right-1 min-w-3.5 rounded-full bg-success px-1 py-px text-center text-xs leading-none font-semibold tabular-nums text-bg ring-2 ring-bg-secondary"
            >
              {runs > RUN_BADGE_MAX ? `${String(RUN_BADGE_MAX)}+` : runs}
            </span>
          )}
        </Button>
      }
    >
      <UpdateDetails indicator={indicator} onClose={() => setOpen(false)} />
    </Popover>
  )
}

/**
 * The sidebar footer's update button: an icon per updater state, with the words in its tooltip
 * and in the popover it opens. It replaces the update toast, which floated over the right panel.
 */
export function SidebarUpdateButton() {
  const indicator = useUpdateIndicator()
  return indicator ? <UpdateChip indicator={indicator} /> : null
}
