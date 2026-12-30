import type { CodeViewItem } from '@pierre/diffs'
import { cardHeaderCountsArranger } from './card-header-counts'

export interface LocalHunkActionHandlers {
  readonly canStageFile: (filePath: string) => boolean
  readonly canUnstageFile: (filePath: string) => boolean
  readonly canRevertFile: (filePath: string) => boolean
  readonly disabledReason?: string
  readonly onStageHunk: (filePath: string, hunkIndex: number) => void
  readonly onUnstageHunk: (filePath: string, hunkIndex: number) => void
  readonly onRevertHunk: (filePath: string, hunkIndex: number) => void
}

const HUNK_ACTIONS_ATTR = 'data-openwaggle-hunk-actions'

function makeActionButton(
  doc: Document,
  label: string,
  disabledReason: string | undefined,
  onClick: () => void,
) {
  const button = doc.createElement('button')
  button.type = 'button'
  button.textContent = label
  button.style.fontSize = '11px'
  button.style.lineHeight = '1'
  button.style.padding = '3px 6px'
  button.style.borderRadius = '4px'
  button.style.border = '1px solid var(--color-border)'
  button.style.background = 'var(--color-bg-secondary)'
  button.style.color = 'var(--color-text-secondary)'
  button.style.cursor = disabledReason ? 'not-allowed' : 'pointer'
  button.style.opacity = disabledReason ? '0.45' : '0.85'
  if (disabledReason) {
    button.disabled = true
    button.title = disabledReason
  } else {
    button.title = label
    button.addEventListener('click', (event) => {
      event.stopPropagation()
      onClick()
    })
  }
  return button
}

/**
 * Composes `cardHeaderCountsArranger` with per-section `Stage` / `Unstage` / `Revert` controls
 * mounted directly onto Pierre's rendered separator rows in the card shadow root (without
 * `unsafeCSS`, keeping Pierre on its fast block layout path).
 *
 * Uses plain action labels ("Stage", "Unstage", "Revert") — never the word "hunk".
 */
export function diffCardPostRenderer(
  uncountedKey: string,
  hunkActions?: LocalHunkActionHandlers | null,
) {
  const arrangeCounts = cardHeaderCountsArranger(uncountedKey)
  return function postRenderDiffCard<LAnnotation>(
    card: HTMLElement,
    instance: unknown,
    phase: unknown,
    context: { readonly item: CodeViewItem<LAnnotation> },
  ) {
    arrangeCounts(card, instance, phase, context)
    if (context.item.type !== 'diff') return
    const root = card.shadowRoot
    if (!root) return

    for (const stale of root.querySelectorAll(`[${HUNK_ACTIONS_ATTR}]`)) {
      stale.remove()
    }
    if (!hunkActions) return

    const filePath = context.item.fileDiff.name
    const showStage = hunkActions.canStageFile(filePath)
    const showUnstage = hunkActions.canUnstageFile(filePath)
    const showRevert = hunkActions.canRevertFile(filePath)
    if (!showStage && !showUnstage && !showRevert) return

    const hunkCount = context.item.fileDiff.hunks.length
    const separators = root.querySelectorAll<HTMLElement>(
      '[data-separator]:not([data-separator-last]) [data-separator-content]',
    )
    separators.forEach((content, hunkIndex) => {
      if (hunkIndex >= hunkCount) return
      content.style.display = 'flex'
      content.style.alignItems = 'center'
      content.style.width = '100%'
      const container = root.ownerDocument.createElement('span')
      container.setAttribute(HUNK_ACTIONS_ATTR, 'true')
      container.style.display = 'inline-flex'
      container.style.alignItems = 'center'
      container.style.gap = '4px'
      container.style.marginLeft = 'auto'
      container.style.paddingRight = '8px'

      if (showStage) {
        container.append(
          makeActionButton(root.ownerDocument, 'Stage', hunkActions.disabledReason, () =>
            hunkActions.onStageHunk(filePath, hunkIndex),
          ),
        )
      }
      if (showUnstage) {
        container.append(
          makeActionButton(root.ownerDocument, 'Unstage', hunkActions.disabledReason, () =>
            hunkActions.onUnstageHunk(filePath, hunkIndex),
          ),
        )
      }
      if (showRevert) {
        container.append(
          makeActionButton(root.ownerDocument, 'Revert', hunkActions.disabledReason, () =>
            hunkActions.onRevertHunk(filePath, hunkIndex),
          ),
        )
      }
      content.append(container)
    })
  }
}
