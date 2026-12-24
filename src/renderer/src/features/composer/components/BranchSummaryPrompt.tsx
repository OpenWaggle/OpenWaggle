import { GitBranch, Loader2 } from 'lucide-react'
import { type RefObject, useRef } from 'react'
import { type BranchSummaryPromptMode, useBranchSummaryStore } from '@/features/chat/state'
import { DOCKED_CARD_TITLE_ATTRIBUTE, useDockedCardFold } from '@/shared/hooks/useDockedCardFold'
import { useDockedCardTopInView } from '@/shared/hooks/useDockedCardTopInView'
import { useEscapeHotkey } from '@/shared/hooks/useEscapeHotkey'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import {
  DockedCardActions,
  DockedCardHeader,
  type DockedCardLayout,
  useDockedCardLayout,
} from '@/shared/ui/DockedCardActions'
import { DockedCardLine, DockedLineLabel } from '@/shared/ui/DockedCardLine'

interface BranchSummaryPromptProps {
  readonly onNoSummary: () => void
  readonly onSummarize: () => void
  readonly onCustomSummary: () => void
  readonly onCancel: () => void
}

function modeCopy(mode: BranchSummaryPromptMode) {
  if (mode === 'custom') {
    return 'Write custom summary instructions in the composer, then press Send.'
  }
  if (mode === 'summarizing') {
    return 'Summarizing the abandoned branch before creating this branch…'
  }
  return 'Keep context from the abandoned branch?'
}

function SummaryButton({
  children,
  disabled,
  onClick,
  variant = 'secondary',
}: {
  readonly children: React.ReactNode
  readonly disabled?: boolean
  readonly onClick: () => void
  readonly variant?: 'primary' | 'secondary' | 'ghost'
}) {
  return (
    <Button
      variant="unstyled"
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'h-6 rounded-md px-2 text-xs transition-colors pointer-coarse:h-touch disabled:cursor-not-allowed disabled:opacity-60',
        variant === 'primary' && 'bg-accent-fill text-on-accent hover:bg-accent-fill-dim',
        variant === 'secondary' && 'border border-border text-text-secondary hover:bg-bg-hover',
        variant === 'ghost' && 'text-text-tertiary hover:bg-bg-hover hover:text-text-secondary',
      )}
    >
      {children}
    </Button>
  )
}

export function BranchSummaryPrompt({
  onNoSummary,
  onSummarize,
  onCustomSummary,
  onCancel,
}: BranchSummaryPromptProps) {
  const prompt = useBranchSummaryStore((state) => state.prompt)
  const mode = prompt?.mode ?? null
  const busy = mode === 'summarizing'

  useEscapeHotkey(onCancel, { enabled: mode !== null && !busy })

  if (!mode) {
    return null
  }

  return (
    <BranchSummaryCard
      mode={mode}
      onCancel={onCancel}
      onCustomSummary={onCustomSummary}
      onNoSummary={onNoSummary}
      onSummarize={onSummarize}
    />
  )
}

/** What the prompt asks, whole and wrapping: cut, it no longer said what. */
function BranchSummaryQuestion({
  mode,
  className,
}: {
  readonly mode: BranchSummaryPromptMode
  readonly className?: string
}) {
  return <div className={cn('text-text-tertiary wrap-anywhere', className)}>{modeCopy(mode)}</div>
}

/**
 * The card without its padding: `cn` only joins classes, and of two utilities for one property the
 * stylesheet's order wins, not the later class, so each use gives its padding whole.
 */
const CARD_CLASS =
  'mb-2 rounded-3xl border border-accent/20 bg-accent-fill/7 text-xs text-text-secondary'
/** With a coarse pointer the buttons are whole 40px targets, 8px apart. */
const BUTTON_ROW_CLASS = 'justify-end gap-1.5 pointer-coarse:gap-2'
const CHOICE_FOLD_LABELS = {
  showLabel: 'Show branch summary choices',
  hideLabel: 'Hide branch summary choices',
  iconOnly: true,
} as const
const CARD_FOLD_LABELS = {
  showLabel: 'Show branch summary',
  hideLabel: 'Hide branch summary',
  iconOnly: true,
} as const
/** The toggle names the choices while the card asks, and the card once it summarizes or waits. */
const foldLabels = (mode: BranchSummaryPromptMode) =>
  mode === 'choice' ? CHOICE_FOLD_LABELS : CARD_FOLD_LABELS
/**
 * Pinned at the dock's bottom in a small chat, the row reaches the card's edges and paints the
 * card's tint over an opaque ground, so the text scrolling under it does not show.
 */
const PINNED_ROW_CLASS =
  '-ml-3 rounded-b-3xl pt-2 pl-3 before:pointer-events-none before:absolute before:inset-0 before:-z-10 before:rounded-b-3xl before:bg-accent-fill/7'
/** The same for the heading pinned at the dock's top. */
const PINNED_HEADER_CLASS =
  '-mt-2 -ml-3 rounded-t-3xl pt-2 pb-1 pl-3 before:pointer-events-none before:absolute before:inset-0 before:-z-10 before:rounded-t-3xl before:bg-accent-fill/7'

/**
 * What the card is and asks. Pinned at the dock's top in a small chat, it is one line, and what it
 * asks scrolls under it, aligned with it.
 */
function BranchSummaryHeading({
  mode,
  layout,
  toggled,
}: {
  readonly mode: BranchSummaryPromptMode
  readonly layout: DockedCardLayout
  readonly toggled: boolean
}) {
  const pinnedEdge = toggled ? '-mr-1 pr-3' : '-mr-3 pr-3'
  return (
    <>
      <DockedCardHeader
        className={cn(
          'flex min-w-0 items-center gap-2',
          layout.pinned ? cn(PINNED_HEADER_CLASS, pinnedEdge) : toggled && 'pr-2',
        )}
        layout={layout}
      >
        <GitBranch className="size-3.5 shrink-0 text-accent" />
        <div className="min-w-0 flex-1">
          <div
            {...{ [DOCKED_CARD_TITLE_ATTRIBUTE]: '' }}
            className="font-medium text-text-primary"
            tabIndex={-1}
          >
            Branch summary
          </div>
          {layout.pinned ? null : <BranchSummaryQuestion mode={mode} />}
        </div>
        {mode === 'summarizing' ? <Loader2 className="size-3.5 animate-spin text-accent" /> : null}
      </DockedCardHeader>
      {layout.pinned ? <BranchSummaryQuestion className="pl-5.5" mode={mode} /> : null}
    </>
  )
}

/**
 * The card folded to one line, in each of its modes: while it asks, with Summarize. Summarizing or
 * waiting for custom instructions it has no decision on its line, and its icon spins as it
 * summarizes.
 */
function BranchSummaryLine({
  cardRef,
  mode,
  onOpen,
  onSummarize,
}: {
  readonly cardRef: RefObject<HTMLDivElement | null>
  readonly mode: BranchSummaryPromptMode
  readonly onOpen: () => void
  readonly onSummarize: () => void
}) {
  return (
    <DockedCardLine
      ref={cardRef}
      className={cn(CARD_CLASS, 'pr-1 pl-3')}
      description={`Branch summary. ${modeCopy(mode)}`}
      icon={
        mode === 'summarizing' ? (
          <Loader2 aria-hidden="true" className="size-3.5 shrink-0 animate-spin text-accent" />
        ) : (
          <GitBranch aria-hidden="true" className="size-3.5 shrink-0 text-accent" />
        )
      }
      label={
        <DockedLineLabel
          detail={modeCopy(mode)}
          name={<span className="shrink-0 font-medium text-text-primary">Branch summary</span>}
        />
      }
      primary={
        mode === 'choice' ? (
          <SummaryButton onClick={onSummarize} variant="primary">
            Summarize
          </SummaryButton>
        ) : undefined
      }
      toggle={{ expanded: false, ...foldLabels(mode), onToggle: onOpen }}
    />
  )
}

/**
 * The prompt while it is open; folded to one line in a short chat until opened, and as another
 * docked card opens there, in every mode: a card that stayed open beside an opened queue overflowed
 * the dock and hid its own heading.
 */
function BranchSummaryCard({
  mode,
  onNoSummary,
  onSummarize,
  onCustomSummary,
  onCancel,
}: BranchSummaryPromptProps & { readonly mode: BranchSummaryPromptMode }) {
  const cardRef = useRef<HTMLDivElement>(null)
  const fold = useDockedCardFold(cardRef)
  const layout = useDockedCardLayout(fold, foldLabels(mode))
  // Opened above an opened queue, which the dock starts at, the prompt shows first.
  useDockedCardTopInView(cardRef, layout.pinned && !fold.folded, mode, {
    startsWhen: 'openedBelow',
  })

  if (fold.folded) {
    return (
      <BranchSummaryLine
        cardRef={cardRef}
        mode={mode}
        onOpen={fold.open}
        onSummarize={onSummarize}
      />
    )
  }
  // With its toggle the card's right and bottom edges are the line's (`pr-1`, no bottom padding),
  // so the toggle sits where the line's was: at the end of the decisions, or alone in their row
  // while the card summarizes.
  const toggled = layout.toggle !== null
  const rowClass = cn(
    BUTTON_ROW_CLASS,
    layout.pinned ? cn(PINNED_ROW_CLASS, toggled ? '-mr-1 pr-1' : '-mr-3 pr-3') : 'mt-2',
  )
  return (
    <div
      className={cn(CARD_CLASS, toggled ? 'pt-2 pr-1 pl-3' : 'px-3 py-2')}
      onFocus={layout.onFocus}
      ref={cardRef}
    >
      <BranchSummaryHeading layout={layout} mode={mode} toggled={toggled} />

      {mode === 'choice' ? (
        <DockedCardActions className={rowClass} layout={layout}>
          <SummaryButton onClick={onCancel} variant="ghost">
            Cancel
          </SummaryButton>
          <SummaryButton onClick={onNoSummary}>No summary</SummaryButton>
          <SummaryButton onClick={onCustomSummary}>Custom</SummaryButton>
          <SummaryButton onClick={onSummarize} variant="primary">
            Summarize
          </SummaryButton>
        </DockedCardActions>
      ) : null}

      {mode === 'custom' ? (
        <DockedCardActions className={rowClass} layout={layout}>
          <SummaryButton onClick={onNoSummary}>No summary</SummaryButton>
          <SummaryButton onClick={onCancel} variant="ghost">
            Cancel
          </SummaryButton>
        </DockedCardActions>
      ) : null}

      {mode === 'summarizing' && toggled ? (
        <DockedCardActions className={rowClass} layout={layout}>
          {null}
        </DockedCardActions>
      ) : null}
    </div>
  )
}
