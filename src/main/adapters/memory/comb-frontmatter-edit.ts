/**
 * Changes a few keys of a note's YAML frontmatter and leaves the rest of the text as it was
 * (OKF 0.3 §4): keys Comb does not know, comments, quoting and folding stay byte for byte, and a
 * value Comb sets to what it already holds is not rewritten. Comb splices the changed values into
 * the source text; where that cannot be done safely (a flow mapping, a value of another shape) it
 * re-serialises the frontmatter through the `yaml` document, which still keeps every key.
 */
import { type Document, isMap, isNode, isScalar, parseDocument, stringify } from 'yaml'

export interface FrontmatterEdit {
  /** A top-level key, or a key inside a top-level mapping such as `generated`. */
  readonly path: readonly [string] | readonly [string, string]
  /** The new value; absent removes the key. */
  readonly value?: string
  /** When an existing value already means `value`, such as the same instant written otherwise. */
  readonly same?: (existing: unknown) => boolean
}

interface Splice {
  readonly start: number
  readonly end: number
  readonly text: string
}

const NOT_SPLICEABLE = Symbol('not spliceable')

/** Where a node's text ends, its trailing comment included (`yaml`'s `[start, valueEnd, nodeEnd]`). */
function nodeEnd(range: readonly [number, number, number]) {
  const [, , end] = range
  return end
}

/** `value` as one YAML scalar, quoted only when it would otherwise read as something else. */
export function scalarText(value: string) {
  return stringify(value, { lineWidth: 0 }).replace(/\n$/, '')
}

function lineStart(text: string, offset: number) {
  return text.lastIndexOf('\n', offset - 1) + 1
}

/** The offset after the line `offset` ends on; `offset` may already be at a line start. */
function afterLine(text: string, offset: number) {
  if (offset > 0 && text[offset - 1] === '\n') return offset
  const newline = text.indexOf('\n', offset)
  return newline === -1 ? text.length : newline + 1
}

function parentMap(document: Document, path: FrontmatterEdit['path']) {
  const parent = path.length === 1 ? document.contents : document.get(path[0], true)
  return isMap(parent) ? parent : null
}

function pairOf(document: Document, path: FrontmatterEdit['path']) {
  const key = path[path.length - 1]
  const parent = parentMap(document, path)
  const pair = parent?.items.find((item) => isScalar(item.key) && item.key.value === key)
  return parent && pair ? { parent, pair } : null
}

function removal(text: string, document: Document, path: FrontmatterEdit['path']) {
  const found = pairOf(document, path)
  if (!found) return null
  const keyRange = isScalar(found.pair.key) ? found.pair.key.range : undefined
  const valueNode = found.pair.value
  const valueRange = isNode(valueNode) ? valueNode.range : keyRange
  if (found.parent.flow || !keyRange || !valueRange) return NOT_SPLICEABLE
  const splice: Splice = {
    start: lineStart(text, keyRange[0]),
    end: afterLine(text, nodeEnd(valueRange)),
    text: '',
  }
  return splice
}

/** The line break the YAML text uses: `\r\n` when its first line ends so, else `\n`. */
function lineBreakOf(text: string) {
  return /\r?\n/.exec(text)?.[0] ?? '\n'
}

/** A line inserted at `at`, after a line break if the text there lacks one, ended as the text's. */
function lineInsertion(text: string, at: number, line: string) {
  const newline = lineBreakOf(text)
  const separator = at > 0 && text[at - 1] !== '\n' ? newline : ''
  const splice: Splice = { start: at, end: at, text: `${separator}${line}${newline}` }
  return splice
}

function insertion(text: string, document: Document, edit: FrontmatterEdit, value: string) {
  const key = edit.path[edit.path.length - 1] ?? ''
  if (edit.path.length === 1) {
    return lineInsertion(text, text.length, `${key}: ${scalarText(value)}`)
  }
  const parent = parentMap(document, edit.path)
  const first = parent?.items[0]
  if (!parent || parent.flow || !isScalar(first?.key) || !first.key.range || !parent.range) {
    return NOT_SPLICEABLE
  }
  const indent = ' '.repeat(first.key.range[0] - lineStart(text, first.key.range[0]))
  const at = afterLine(text, nodeEnd(parent.range))
  return lineInsertion(text, at, `${indent}${key}: ${scalarText(value)}`)
}

function spliceFor(text: string, document: Document, edit: FrontmatterEdit) {
  const { value } = edit
  if (value === undefined) return removal(text, document, edit.path)
  const current = document.getIn(edit.path, true)
  if (current === undefined) return insertion(text, document, edit, value)
  if (!isScalar(current) || !current.range) return NOT_SPLICEABLE
  const same = edit.same ?? ((existing: unknown) => existing === value)
  if (same(current.value)) return null
  const [start, end] = current.range
  const keptBreak = /\r?\n$/.exec(text.slice(start, end))?.[0] ?? ''
  const splice: Splice = { start, end, text: `${scalarText(value)}${keptBreak}` }
  return splice
}

function applySplices(text: string, splices: readonly Splice[]) {
  const ordered = splices
    .map((splice, index) => ({ splice, index }))
    .sort((left, right) => right.splice.start - left.splice.start || right.index - left.index)
  let result = text
  for (const { splice } of ordered) {
    result = `${result.slice(0, splice.start)}${splice.text}${result.slice(splice.end)}`
  }
  return result
}

function holdsEdits(yamlText: string, edits: readonly FrontmatterEdit[]) {
  const document = parseDocument(yamlText)
  if (document.errors.length > 0 || !isMap(document.contents)) return false
  return edits.every((edit) => {
    const value: unknown = document.getIn(edit.path)
    if (edit.value === undefined) return !document.hasIn(edit.path)
    return value === edit.value || edit.same?.(value) === true
  })
}

function reserialized(document: Document, edits: readonly FrontmatterEdit[]) {
  for (const edit of edits) {
    if (edit.value === undefined) {
      document.deleteIn(edit.path)
      continue
    }
    if (!(edit.same?.(document.getIn(edit.path)) ?? false)) document.setIn(edit.path, edit.value)
  }
  return document.toString({ lineWidth: 0 })
}

/** `yamlText` with `edits` made; `yamlText` must parse as a mapping. */
export function editFrontmatter(yamlText: string, edits: readonly FrontmatterEdit[]) {
  const document = parseDocument(yamlText)
  const splices: Splice[] = []
  for (const edit of edits) {
    const splice = spliceFor(yamlText, document, edit)
    if (splice === NOT_SPLICEABLE) return reserialized(document, edits)
    if (splice) splices.push(splice)
  }
  const edited = applySplices(yamlText, splices)
  return holdsEdits(edited, edits) ? edited : reserialized(parseDocument(yamlText), edits)
}
