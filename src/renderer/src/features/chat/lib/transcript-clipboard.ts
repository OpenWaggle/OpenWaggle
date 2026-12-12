/**
 * Transcript content as the clipboard takes it: clean HTML that keeps the structure (bold, lists,
 * links, code, tables) without the app's classes and colours, so a paste into a chat or document
 * app keeps the formatting but not the dark theme, and the plain text the same content reads as.
 */

/** Separated from what follows by a blank line in the plain text. */
const BLOCK_TAGS: ReadonlySet<string> = new Set([
  'P',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'BLOCKQUOTE',
  'PRE',
  'TABLE',
  'UL',
  'OL',
  'HR',
])
/** Kept, without attributes, in the HTML. */
const KEPT_TAGS: ReadonlySet<string> = new Set([
  ...BLOCK_TAGS,
  'LI',
  'THEAD',
  'TBODY',
  'TR',
  'TH',
  'TD',
  'STRONG',
  'B',
  'EM',
  'I',
  'DEL',
  'S',
  'CODE',
  'BR',
])
/** Chrome and embedded content a copy leaves out; TIME is a message's age, stale once pasted. */
const SKIPPED_TAGS: ReadonlySet<string> = new Set([
  'BUTTON',
  'TIME',
  'SVG',
  'SCRIPT',
  'STYLE',
  'IFRAME',
  'TEMPLATE',
  'IMG',
])
/**
 * Ancestors a range's clone leaves out that its formatting needs: without its `PRE`, a selection
 * inside a code block lost its line breaks; without its `OL`, list items lost their numbers.
 */
const WRAPPING_TAGS: ReadonlySet<string> = new Set([
  'PRE',
  'OL',
  'UL',
  'BLOCKQUOTE',
  'TABLE',
  'THEAD',
  'TBODY',
  'TR',
  'STRONG',
  'B',
  'EM',
  'I',
  'DEL',
  'S',
  'A',
])
/** A block the selection is words inside of: its words are copied without its own formatting. */
const WORDS_BOUNDARY_TAGS: ReadonlySet<string> = new Set([
  'LI',
  'P',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'TD',
  'TH',
  'BODY',
])
const SAFE_LINK = /^(?:https?:|mailto:)/iu
const LIST_INDENT = '  '
/** Line breaks after a paragraph: a blank line. */
const PARAGRAPH_BREAK = 2
const BULLET = '• '

interface Serializer {
  html: string
  text: string
  listDepth: number
}

function escapeHtml(text: string) {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

/** Ends the plain text with at least `count` line breaks, unless nothing was written yet. */
function breakLines(state: Serializer, count: number) {
  if (state.text.length === 0) return
  const trailing = /\n*$/u.exec(state.text)?.[0].length ?? 0
  if (trailing < count) state.text += '\n'.repeat(count - trailing)
}

function skipped(element: Element) {
  return (
    SKIPPED_TAGS.has(element.tagName.toUpperCase()) ||
    element.hasAttribute('data-copy-skip') ||
    element.getAttribute('aria-hidden') === 'true'
  )
}

/** The element's own text, without the chrome a copy leaves out. */
function visibleText(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? ''
  if (node instanceof Element && skipped(node)) return ''
  return [...node.childNodes].map(visibleText).join('')
}

function writeText(node: Node, state: Serializer) {
  const value = node.textContent ?? ''
  if (value.trim().length === 0) {
    // Whitespace between blocks is layout, not content.
    if (state.text.length > 0 && !/\s$/u.test(state.text)) state.text += ' '
    const parent = node.parentElement
    if (parent !== null && !BLOCK_TAGS.has(parent.tagName) && parent.tagName !== 'LI') {
      state.html += ' '
    }
    return
  }
  const collapsed = value.replace(/\s+/gu, ' ')
  state.text += /(?:^|\n)$/u.test(state.text) ? collapsed.trimStart() : collapsed
  state.html += escapeHtml(collapsed)
}

/** The number a numbered list starts at. */
function listStart(list: Element) {
  const start = Number(list.getAttribute('start') ?? '1')
  return Number.isInteger(start) ? start : 1
}

function listMarker(item: Element) {
  const list = item.parentElement
  if (list?.tagName !== 'OL') return BULLET
  const index = [...list.children].filter((child) => child.tagName === 'LI').indexOf(item)
  return `${String(listStart(list) + Math.max(index, 0))}. `
}

/** An opening tag, with the start of a numbered list that does not start at 1. */
function htmlOpeningTag(element: Element, tag: string) {
  const name = tag.toLowerCase()
  const start = tag === 'OL' ? listStart(element) : 1
  return start === 1 ? `<${name}>` : `<${name} start="${String(start)}">`
}

function writePre(element: Element, state: Serializer) {
  const code = visibleText(element).replace(/\n$/u, '')
  breakLines(state, PARAGRAPH_BREAK)
  state.text += code
  state.html += `<pre><code>${escapeHtml(code)}</code></pre>`
  breakLines(state, PARAGRAPH_BREAK)
}

function openTag(element: Element, tag: string, state: Serializer) {
  const list = tag === 'UL' || tag === 'OL'
  if (BLOCK_TAGS.has(tag)) breakLines(state, list && state.listDepth > 0 ? 1 : PARAGRAPH_BREAK)
  if (tag === 'LI') {
    breakLines(state, 1)
    state.text += `${LIST_INDENT.repeat(Math.max(state.listDepth - 1, 0))}${listMarker(element)}`
  }
  if (tag === 'TR') breakLines(state, 1)
  if ((tag === 'TD' || tag === 'TH') && element.previousElementSibling !== null) state.text += '\t'
  if (tag === 'BR') state.text += '\n'
  state.html += htmlOpeningTag(element, tag)
  if (list) state.listDepth += 1
}

function closeTag(tag: string, state: Serializer) {
  if (tag === 'UL' || tag === 'OL') state.listDepth -= 1
  if (tag !== 'BR' && tag !== 'HR') state.html += `</${tag.toLowerCase()}>`
  if (BLOCK_TAGS.has(tag)) breakLines(state, state.listDepth > 0 ? 1 : PARAGRAPH_BREAK)
}

function writeLink(element: Element, state: Serializer) {
  const href = element.getAttribute('href') ?? ''
  const safe = SAFE_LINK.test(href)
  if (safe) state.html += `<a href="${escapeHtml(href)}">`
  writeChildren(element, state)
  if (safe) state.html += '</a>'
}

function writeNode(node: Node, state: Serializer) {
  if (node.nodeType === Node.TEXT_NODE) {
    writeText(node, state)
    return
  }
  if (!(node instanceof Element)) {
    writeChildren(node, state)
    return
  }
  if (skipped(node)) return
  const tag = node.tagName.toUpperCase()
  if (tag === 'PRE') {
    writePre(node, state)
    return
  }
  if (tag === 'A') {
    writeLink(node, state)
    return
  }
  if (!KEPT_TAGS.has(tag)) {
    writeChildren(node, state)
    return
  }
  openTag(node, tag, state)
  writeChildren(node, state)
  closeTag(tag, state)
}

function writeChildren(node: Node, state: Serializer) {
  for (const child of node.childNodes) writeNode(child, state)
}

/** Numbers `copy` of the numbered list `list` from the first item the range reaches. */
function numberFromFirstSelectedItem(list: Element, copy: Element, range: Range) {
  const items = [...list.children].filter((child) => child.tagName === 'LI')
  const first = Math.max(
    items.findIndex((item) => range.intersectsNode(item)),
    0,
  )
  copy.setAttribute('start', String(listStart(list) + first))
}

/** A shallow copy of `ancestor` around `content`; a numbered list starts at the first item kept. */
function wrapped(ancestor: Element, content: Node, range: Range) {
  const wrapper = ancestor.cloneNode(false)
  if (!(wrapper instanceof Element)) return content
  if (ancestor.tagName === 'OL') numberFromFirstSelectedItem(ancestor, wrapper, range)
  wrapper.appendChild(content)
  return wrapper
}

/**
 * Renumbers the numbered lists a range starts inside of. The clone holds only their selected items,
 * first on its leading path, one copy per ancestor of the range's start below the common one.
 */
function numberClonedStartLists(range: Range, clone: DocumentFragment) {
  const originals: Node[] = []
  for (let node: Node | null = range.startContainer; node !== null; node = node.parentNode) {
    if (node === range.commonAncestorContainer) break
    originals.unshift(node)
  }
  let copy = clone.firstChild
  for (const original of originals) {
    if (copy === null || copy.nodeName !== original.nodeName) return
    if (original instanceof Element && copy instanceof Element && original.tagName === 'OL') {
      numberFromFirstSelectedItem(original, copy, range)
    }
    copy = copy.firstChild
  }
}

/** A selection as the clipboard takes it, in the code block, list or emphasis it sits in. */
export function rangeClipboardContent(range: Range) {
  const clone = range.cloneContents()
  numberClonedStartLists(range, clone)
  let content: Node = clone
  const common = range.commonAncestorContainer
  let ancestor = common instanceof Element ? common : common.parentElement
  while (ancestor !== null && !WORDS_BOUNDARY_TAGS.has(ancestor.tagName.toUpperCase())) {
    if (WRAPPING_TAGS.has(ancestor.tagName.toUpperCase())) {
      content = wrapped(ancestor, content, range)
    }
    ancestor = ancestor.parentElement
  }
  return transcriptClipboardContent(content)
}

/** Formatted transcript content as clipboard HTML and the plain text it reads as. */
export function transcriptClipboardContent(content: Node) {
  const state: Serializer = { html: '', text: '', listDepth: 0 }
  writeNode(content, state)
  const text = state.text
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .replace(/\n{3,}/gu, '\n\n')
    .trim()
  return { text, html: state.html.trim() }
}
