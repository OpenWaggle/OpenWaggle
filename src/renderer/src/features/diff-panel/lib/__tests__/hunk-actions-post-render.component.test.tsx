import { type CodeViewItem, parsePatchFiles } from '@pierre/diffs'
import { describe, expect, it, vi } from 'vitest'
import { diffCardPostRenderer, type LocalHunkActionHandlers } from '../hunk-actions-post-render'

function makeHandlers() {
  const onStageHunk = vi.fn()
  const onUnstageHunk = vi.fn()
  const onRevertHunk = vi.fn()
  const handlers: LocalHunkActionHandlers = {
    canStageFile: () => true,
    canUnstageFile: () => false,
    canRevertFile: () => true,
    onStageHunk,
    onUnstageHunk,
    onRevertHunk,
  }
  return { handlers, onStageHunk, onUnstageHunk, onRevertHunk }
}

function makeItemFromPatch(patchText: string) {
  const parsed = parsePatchFiles(patchText)
  const fileDiff = parsed[0]?.files[0]
  if (fileDiff === undefined) throw new Error('Expected parsed file diff')
  const item: CodeViewItem<unknown> = {
    id: `diff:${fileDiff.name}`,
    type: 'diff',
    fileDiff,
    version: 1,
  }
  return item
}

function createSeparator(doc: Document, isLast = false) {
  const sep = doc.createElement('div')
  sep.setAttribute('data-separator', 'line-info')
  if (isLast) sep.setAttribute('data-separator-last', '')
  const content = doc.createElement('div')
  content.setAttribute('data-separator-content', '')
  content.textContent = '10 unmodified lines'
  sep.append(content)
  return sep
}

const LINE_ONE_AND_LATER_HUNK_PATCH = [
  'diff --git a/src/app.ts b/src/app.ts',
  '--- a/src/app.ts',
  '+++ b/src/app.ts',
  '@@ -1,3 +1,3 @@',
  '-const a = 1',
  '+const a = 2',
  ' const b = 2',
  ' const c = 3',
  '@@ -20,3 +20,3 @@',
  ' const x = 20',
  '-const y = 21',
  '+const y = 99',
  ' const z = 22',
].join('\n')

const LATER_ONLY_HUNK_PATCH = [
  'diff --git a/src/app.ts b/src/app.ts',
  '--- a/src/app.ts',
  '+++ b/src/app.ts',
  '@@ -15,3 +15,3 @@',
  ' const x = 15',
  '-const y = 16',
  '+const y = 42',
  ' const z = 17',
].join('\n')

describe('diffCardPostRenderer', () => {
  it('maps leading separators to exact hunk indices when hunk 0 starts at line 1 and ignores gutter duplicates', () => {
    const card = document.createElement('div')
    const shadow = card.attachShadow({ mode: 'open' })
    const code = document.createElement('div')
    code.setAttribute('data-code', '')

    // Pierre emits [data-separator] in both [data-gutter] and [data-content].
    const gutter = document.createElement('div')
    gutter.setAttribute('data-gutter', '')
    gutter.append(createSeparator(document), createSeparator(document, true))

    const content = document.createElement('div')
    content.setAttribute('data-content', '')
    content.append(createSeparator(document), createSeparator(document, true))

    code.append(gutter, content)
    shadow.append(code)

    const { handlers, onStageHunk, onRevertHunk } = makeHandlers()
    const postRender = diffCardPostRenderer('key', handlers)
    // Hunk 0 starts at line 1 (collapsedBefore === 0), Hunk 1 starts at line 20 (collapsedBefore > 0).
    postRender(card, null, 'render', { item: makeItemFromPatch(LINE_ONE_AND_LATER_HUNK_PATCH) })

    expect(gutter.querySelectorAll('[data-openwaggle-hunk-actions]')).toHaveLength(0)

    const clusters = content.querySelectorAll('[data-openwaggle-hunk-actions]')
    expect(clusters).toHaveLength(2)

    const hunk0Cluster = content.querySelector('[data-openwaggle-hunk-actions="0"]')
    const hunk1Cluster = content.querySelector('[data-openwaggle-hunk-actions="1"]')
    expect(hunk0Cluster).not.toBeNull()
    expect(hunk1Cluster).not.toBeNull()

    hunk0Cluster?.querySelectorAll('button')[0]?.click()
    hunk1Cluster?.querySelectorAll('button')[1]?.click()

    expect(onStageHunk).toHaveBeenCalledWith('src/app.ts', 0)
    expect(onRevertHunk).toHaveBeenCalledWith('src/app.ts', 1)
  })

  it('mounts controls once in split view on the additions column only', () => {
    const card = document.createElement('div')
    const shadow = card.attachShadow({ mode: 'open' })

    const deletions = document.createElement('div')
    deletions.setAttribute('data-deletions', '')
    const delContent = document.createElement('div')
    delContent.setAttribute('data-content', '')
    delContent.append(createSeparator(document))
    deletions.append(delContent)

    const additions = document.createElement('div')
    additions.setAttribute('data-additions', '')
    const addContent = document.createElement('div')
    addContent.setAttribute('data-content', '')
    addContent.append(createSeparator(document))
    additions.append(addContent)

    shadow.append(deletions, additions)

    const { handlers, onStageHunk } = makeHandlers()
    const postRender = diffCardPostRenderer('key', handlers)
    postRender(card, null, 'render', { item: makeItemFromPatch(LATER_ONLY_HUNK_PATCH) })

    expect(delContent.querySelectorAll('[data-openwaggle-hunk-actions]')).toHaveLength(0)
    expect(addContent.querySelectorAll('[data-openwaggle-hunk-actions]')).toHaveLength(1)

    addContent
      .querySelector('[data-openwaggle-hunk-actions="0"] button')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(onStageHunk).toHaveBeenCalledWith('src/app.ts', 0)
  })

  it('maps virtualized separators via data-line-index and omits hunk 0 overlay when hunk 0 is scrolled out', () => {
    const item = makeItemFromPatch(LINE_ONE_AND_LATER_HUNK_PATCH)
    const hunk1UnifiedStart =
      item.type === 'diff' ? (item.fileDiff.hunks[1]?.unifiedLineStart ?? 4) : 4

    const card = document.createElement('div')
    const shadow = card.attachShadow({ mode: 'open' })
    const code = document.createElement('div')
    code.setAttribute('data-code', '')
    const content = document.createElement('div')
    content.setAttribute('data-content', '')

    // Virtualized window starts at hunk 1 (hunk 0 is off-screen above renderRange).
    const sep = createSeparator(document)
    const firstVisibleLine = document.createElement('div')
    firstVisibleLine.setAttribute('data-line', '')
    firstVisibleLine.setAttribute('data-line-index', `${String(hunk1UnifiedStart)},0`)
    content.append(sep, firstVisibleLine)

    code.append(content)
    shadow.append(code)

    const { handlers, onRevertHunk } = makeHandlers()
    const postRender = diffCardPostRenderer('key', handlers)
    postRender(card, null, 'render', { item })

    // Hunk 0 overlay must NOT mount because hunk 0 is outside the virtualized window.
    expect(content.querySelector('[data-openwaggle-hunk-actions="0"]')).toBeNull()
    const hunk1Cluster = content.querySelector('[data-openwaggle-hunk-actions="1"]')
    expect(hunk1Cluster).not.toBeNull()
    hunk1Cluster?.querySelectorAll('button')[1]?.click()
    expect(onRevertHunk).toHaveBeenCalledWith('src/app.ts', 1)
  })
})
