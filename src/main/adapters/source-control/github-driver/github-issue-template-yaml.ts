const FORM_ITEM_MAX_INDENT = 2
const REGEX_KEY_GROUP = 2
const REGEX_VALUE_GROUP = 3

export interface CheckboxOption {
  label: string
  required: boolean
}

export interface RawFormItem {
  type: string
  id: string
  attributes: Map<string, string | string[] | CheckboxOption[]>
  required: boolean
}

export function unquote(raw: string) {
  const trimmed = raw.trim()
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1)
  }
  return trimmed
}

export function parseInlineArray(raw: string) {
  const inner = raw.trim().slice(1, -1).trim()
  if (inner === '') return []
  return inner
    .split(',')
    .map((part) => unquote(part))
    .filter((part) => part.length > 0)
}

export function parseStringList(value: string | readonly string[] | undefined) {
  if (value === undefined) return []
  if (typeof value !== 'string') return [...value].filter((v) => v.length > 0)
  const trimmed = value.trim()
  if (trimmed === '') return []
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) return parseInlineArray(trimmed)
  return trimmed
    .split(',')
    .map((part) => unquote(part))
    .filter((part) => part.length > 0)
}

export function indentOf(line: string) {
  let count = 0
  while (count < line.length && line[count] === ' ') count += 1
  return count
}

export function readBlockScalar(
  lines: readonly string[],
  startIndex: number,
  parentIndent: number,
) {
  const collected: string[] = []
  let index = startIndex
  let blockIndent: number | null = null
  while (index < lines.length) {
    const line = lines[index] ?? ''
    if (line.trim() === '') {
      collected.push('')
      index += 1
      continue
    }
    const ind = indentOf(line)
    if (ind <= parentIndent) break
    blockIndent ??= ind
    collected.push(line.slice(Math.min(ind, blockIndent)))
    index += 1
  }
  while (collected.length > 0 && collected.at(-1) === '') collected.pop()
  return { text: collected.join('\n'), nextIndex: index }
}

function readDashedList(lines: readonly string[], startIndex: number, parentIndent: number) {
  const items: string[] = []
  let i = startIndex
  while (i < lines.length) {
    const next = lines[i] ?? ''
    const nextTrimmed = next.trim()
    if (nextTrimmed === '' || nextTrimmed.startsWith('#')) {
      i += 1
      continue
    }
    if (indentOf(next) <= parentIndent) break
    const itemMatch = /^\s*-\s+(.*)$/u.exec(next)
    if (itemMatch?.[1] !== undefined) items.push(unquote(itemMatch[1]))
    i += 1
  }
  return { items, nextIndex: i }
}

function splitKeyValue(trimmed: string) {
  const colon = trimmed.indexOf(':')
  if (colon <= 0) return null
  return { key: trimmed.slice(0, colon).trim(), rest: trimmed.slice(colon + 1).trim() }
}

/** Parse flat YAML frontmatter key/value pairs (supports inline arrays and dashed lists). */
export function parseSimpleYamlMap(raw: string) {
  const lines = raw.replace(/\r\n/gu, '\n').split('\n')
  const map = new Map<string, string | string[]>()
  let i = 0
  while (i < lines.length) {
    const line = lines[i] ?? ''
    const trimmed = line.trim()
    if (trimmed === '' || trimmed.startsWith('#')) {
      i += 1
      continue
    }
    const entry = splitKeyValue(trimmed)
    if (entry === null) {
      i += 1
      continue
    }
    const ind = indentOf(line)
    if (entry.rest === '|' || entry.rest === '>') {
      const block = readBlockScalar(lines, i + 1, ind)
      map.set(entry.key, block.text)
      i = block.nextIndex
      continue
    }
    if (entry.rest !== '') {
      const isArray = entry.rest.startsWith('[') && entry.rest.endsWith(']')
      map.set(entry.key, isArray ? parseInlineArray(entry.rest) : unquote(entry.rest))
      i += 1
      continue
    }
    const list = readDashedList(lines, i + 1, ind)
    map.set(entry.key, list.items)
    i = list.nextIndex
  }
  return map
}

function readOptionsList(lines: readonly string[], startIndex: number, parentIndent: number) {
  const stringOptions: string[] = []
  const checkOptions: CheckboxOption[] = []
  let isCheckboxes = false
  let i = startIndex
  while (i < lines.length) {
    const line = lines[i] ?? ''
    const trimmed = line.trim()
    if (trimmed === '' || trimmed.startsWith('#')) {
      i += 1
      continue
    }
    if (indentOf(line) <= parentIndent) break
    const labelStart = /^\s*-\s+label:\s*(.*)$/u.exec(line)
    if (labelStart !== null) {
      isCheckboxes = true
      checkOptions.push({ label: unquote(labelStart[1] ?? ''), required: false })
      i += 1
      continue
    }
    const reqMatch = /^\s*required:\s*(true|false)\s*$/u.exec(line)
    if (reqMatch !== null && checkOptions.length > 0) {
      const last = checkOptions.at(-1)
      if (last !== undefined) last.required = reqMatch[1] === 'true'
      i += 1
      continue
    }
    const plain = /^\s*-\s+(.*)$/u.exec(line)
    if (plain?.[1] !== undefined) stringOptions.push(unquote(plain[1]))
    i += 1
  }
  return { options: isCheckboxes ? checkOptions : stringOptions, nextIndex: i }
}

function applyRootField(item: RawFormItem, key: string, value: string) {
  if (key === 'type') item.type = value
  if (key === 'id') item.id = value
}

function applyAttributeLine(
  item: RawFormItem,
  lines: readonly string[],
  index: number,
  ind: number,
  key: string,
  rest: string,
) {
  if (rest === '|' || rest === '>') {
    const block = readBlockScalar(lines, index + 1, ind)
    item.attributes.set(key, block.text)
    return block.nextIndex
  }
  if (rest !== '') {
    const isArray = rest.startsWith('[') && rest.endsWith(']')
    item.attributes.set(key, isArray ? parseInlineArray(rest) : unquote(rest))
    return index + 1
  }
  if (key === 'options') {
    const parsed = readOptionsList(lines, index + 1, ind)
    item.attributes.set('options', parsed.options)
    return parsed.nextIndex
  }
  return index + 1
}

interface FormParseState {
  items: RawFormItem[]
  current: RawFormItem | null
  section: 'root' | 'attributes' | 'validations'
  sectionIndent: number
}

function advanceFormSection(state: FormParseState, trimmed: string, ind: number) {
  if (trimmed === 'attributes:' || trimmed === 'validations:') {
    state.section = trimmed === 'attributes:' ? 'attributes' : 'validations'
    state.sectionIndent = ind
    return true
  }
  if (state.section !== 'root' && ind <= state.sectionIndent) state.section = 'root'
  return false
}

function stepFormBodyLine(
  state: FormParseState,
  lines: readonly string[],
  index: number,
  line: string,
  trimmed: string,
  ind: number,
) {
  const itemStart = /^(\s*)-\s+([A-Za-z0-9_-]+):\s*(.*)$/u.exec(line)
  if (itemStart !== null && (state.current === null || ind <= FORM_ITEM_MAX_INDENT)) {
    state.current = { type: '', id: '', attributes: new Map(), required: false }
    state.items.push(state.current)
    state.section = 'root'
    applyRootField(
      state.current,
      itemStart[REGEX_KEY_GROUP] ?? '',
      unquote(itemStart[REGEX_VALUE_GROUP] ?? ''),
    )
    return index + 1
  }
  if (state.current === null) return index + 1
  if (advanceFormSection(state, trimmed, ind)) return index + 1
  const entry = splitKeyValue(trimmed)
  if (entry === null) return index + 1
  if (state.section === 'root') {
    applyRootField(state.current, entry.key, unquote(entry.rest))
    return index + 1
  }
  if (state.section === 'validations') {
    if (entry.key === 'required') state.current.required = entry.rest === 'true'
    return index + 1
  }
  return applyAttributeLine(state.current, lines, index, ind, entry.key, entry.rest)
}

export function parseFormBodyItems(lines: readonly string[], startIndex: number) {
  const state: FormParseState = { items: [], current: null, section: 'root', sectionIndent: 0 }
  let i = startIndex
  while (i < lines.length) {
    const line = lines[i] ?? ''
    const trimmed = line.trim()
    if (trimmed === '' || trimmed.startsWith('#')) {
      i += 1
      continue
    }
    const ind = indentOf(line)
    if (ind === 0 && !trimmed.startsWith('-')) break
    i = stepFormBodyLine(state, lines, i, line, trimmed, ind)
  }
  return state.items
}
