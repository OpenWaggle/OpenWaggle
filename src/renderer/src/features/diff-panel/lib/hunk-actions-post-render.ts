import type { CodeViewItem, FileDiffMetadata } from '@pierre/diffs'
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
const RADIX_DECIMAL = 10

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
  if (splitAdditions !== null) return { column: splitAdditions, isSplit: true }
  const contents = root.querySelectorAll<HTMLElement>('[data-content]')
  const column = contents.item(contents.length - 1)
  return column === null ? null : { column, isSplit: false }
}

/**
 * Map a Pierre `[data-line][data-line-index="<unified>,<split>"]` element back to its exact
 * hunk index in `fileDiff.hunks`, safe under `CodeView` virtualization (`renderRange`).
 */
function hunkIndexForLineElement(
  lineEl: Element | null,
  hunks: FileDiffMetadata['hunks'],
  isSplit: boolean,
) {
  const raw = lineEl?.getAttribute('data-line-index')
  if (!raw) return null
  const [unifiedText, splitText] = raw.split(',')
  const parsed = Number.parseInt(isSplit ? (splitText ?? '') : (unifiedText ?? ''), RADIX_DECIMAL)
  if (Number.isNaN(parsed)) return null

  for (let index = 0; index < hunks.length; index += 1) {
    const hunk = hunks[index]
    if (!hunk) continue
    const start = isSplit ? hunk.splitLineStart : hunk.unifiedLineStart
    const count = isSplit ? hunk.splitLineCount : hunk.unifiedLineCount
    if (parsed >= start && parsed < start + count) return index
  }
  return null
}

function nextRenderedLineAfter(separator: Element) {
  let cursor = separator.nextElementSibling
  while (cursor !== null) {
    if (cursor.hasAttribute('data-line')) return cursor
    if (cursor.hasAttribute('data-separator')) return null
    cursor = cursor.nextElementSibling
  }
  return null
}

function resolveHunkIndexForSeparator(
  separator: Element,
  separatorIndex: number,
  separatorHunkIndices: readonly number[],
  hunks: FileDiffMetadata['hunks'],
  isSplit: boolean,
) {
  const nextLine = nextRenderedLineAfter(separator)
  const fromLineIndex = hunkIndexForLineElement(nextLine, hunks, isSplit)
  if (fromLineIndex !== null) return fromLineIndex
  return separatorHunkIndices[separatorIndex] ?? null
}

function shouldMountLineOneOverlay(
  contentColumn: HTMLElement,
  hunks: FileDiffMetadata['hunks'],
  isSplit: boolean,
) {
  if (hunks[0]?.collapsedBefore !== 0) return false
  const firstLine = contentColumn.querySelector('[data-line][data-line-index]')
  if (firstLine === null) return true
  return hunkIndexForLineElement(firstLine, hunks, isSplit) === 0
}

/**
 * Composes `cardHeaderCountsArranger` with per-section `Stage` / `Unstage` / `Revert` controls
 * mounted onto Pierre's rendered hunk separators in the card shadow root (without `unsafeCSS`,
 * keeping Pierre on its fast block layout path).
 *
 * Maps each rendered leading separator back to its exact index in `fileDiff.hunks` via Pierre's
 * `data-line-index` attributes (safe under `CodeView` virtualization and `collapsedBefore === 0`
 * line-1 hunks). Uses plain action labels ("Stage", "Unstage", "Revert") — never "hunk".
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

    const target = findPrimaryContentColumn(root)
    if (target === null) return
    const { column: contentColumn, isSplit } = target

    const hunks = context.item.fileDiff.hunks
    const separatorHunkIndices = hunks.flatMap((hunk, index) =>
      hunk.collapsedBefore > 0 ? [index] : [],
    )

    const separators = contentColumn.querySelectorAll<HTMLElement>(
      ':scope > [data-separator]:not([data-separator-last])',
    )
    separators.forEach((separator, separatorIndex) => {
      const content = separator.querySelector<HTMLElement>('[data-separator-content]')
      if (content === null) return
      const actualHunkIndex = resolveHunkIndexForSeparator(
        separator,
        separatorIndex,
        separatorHunkIndices,
        hunks,
        isSplit,
      )
      if (actualHunkIndex === null) return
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

    // Hunk 0 starting at line 1 emits no leading separator (`collapsedBefore === 0`).
    // Mount its controls at top-right only while hunk 0 is actually in the virtualized window.
    if (shouldMountLineOneOverlay(contentColumn, hunks, isSplit)) {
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
