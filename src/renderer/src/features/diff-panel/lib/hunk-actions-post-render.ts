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

function buildHunkButtons(
  doc: Document,
  filePath: string,
  hunkIndex: number,
  flags: { readonly stage: boolean; readonly unstage: boolean; readonly revert: boolean },
  hunkActions: LocalHunkActionHandlers,
) {
  const container = doc.createElement('span')
  container.setAttribute(HUNK_ACTIONS_ATTR, String(hunkIndex))
  container.style.display = 'inline-flex'
  container.style.alignItems = 'center'
  container.style.gap = '4px'

  if (flags.stage) {
    container.append(
      makeActionButton(doc, 'Stage', hunkActions.disabledReason, () =>
        hunkActions.onStageHunk(filePath, hunkIndex),
      ),
    )
  }
  if (flags.unstage) {
    container.append(
      makeActionButton(doc, 'Unstage', hunkActions.disabledReason, () =>
        hunkActions.onUnstageHunk(filePath, hunkIndex),
      ),
    )
  }
  if (flags.revert) {
    container.append(
      makeActionButton(doc, 'Revert', hunkActions.disabledReason, () =>
        hunkActions.onRevertHunk(filePath, hunkIndex),
      ),
    )
  }
  return container
}

/**
 * Pick the single visible `[data-content]` column for mounting per-section controls:
 * in split view prefer the additions column so buttons render once (never duplicated in
 * deletions or `[data-gutter]`); in unified view use the sole `[data-content]` column.
 */
function findPrimaryContentColumn(root: ShadowRoot) {
  const splitAdditions = root.querySelector<HTMLElement>('[data-additions] [data-content]')
  if (splitAdditions !== null) return splitAdditions
  const contents = root.querySelectorAll<HTMLElement>('[data-content]')
  return contents.item(contents.length - 1)
}

/**
 * Composes `cardHeaderCountsArranger` with per-section `Stage` / `Unstage` / `Revert` controls
 * mounted onto Pierre's rendered hunk separators in the card shadow root (without `unsafeCSS`,
 * keeping Pierre on its fast block layout path).
 *
 * Maps each rendered leading separator back to its exact index in `fileDiff.hunks` (accounting
 * for `collapsedBefore === 0` line-1 hunks that omit a leading separator) and mounts line-1 hunk
 * actions cleanly at top-right of the content column without shifting gutter alignment.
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
    const flags = {
      stage: hunkActions.canStageFile(filePath),
      unstage: hunkActions.canUnstageFile(filePath),
      revert: hunkActions.canRevertFile(filePath),
    }
    if (!flags.stage && !flags.unstage && !flags.revert) return

    const contentColumn = findPrimaryContentColumn(root)
    if (contentColumn === null) return

    const hunks = context.item.fileDiff.hunks
    const separatorHunkIndices = hunks.flatMap((hunk, index) =>
      hunk.collapsedBefore > 0 ? [index] : [],
    )

    const separators = contentColumn.querySelectorAll<HTMLElement>(
      ':scope > [data-separator]:not([data-separator-last]) [data-separator-content]',
    )
    separators.forEach((content, separatorIndex) => {
      const actualHunkIndex = separatorHunkIndices[separatorIndex]
      if (actualHunkIndex === undefined) return
      content.style.display = 'flex'
      content.style.alignItems = 'center'
      content.style.width = '100%'
      const container = buildHunkButtons(
        root.ownerDocument,
        filePath,
        actualHunkIndex,
        flags,
        hunkActions,
      )
      container.style.marginLeft = 'auto'
      container.style.paddingRight = '8px'
      content.append(container)
    })

    // Hunk 0 starting at line 1 emits no leading separator in Pierre (`collapsedBefore === 0`).
    // Anchor its controls at top-right of `[data-content]` so line alignment with `[data-gutter]`
    // stays untouched while still giving hunk 0 exact Stage / Unstage / Revert actions.
    const firstHunk = hunks[0]
    if (firstHunk?.collapsedBefore === 0) {
      contentColumn.style.position = 'relative'
      const overlay = buildHunkButtons(root.ownerDocument, filePath, 0, flags, hunkActions)
      overlay.style.position = 'absolute'
      overlay.style.top = '4px'
      overlay.style.right = '8px'
      overlay.style.zIndex = '2'
      contentColumn.append(overlay)
    }
  }
}
