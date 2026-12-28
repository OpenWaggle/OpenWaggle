import { tryParseEmbeddedJson } from './structured-json'

export const MAX_RENDERED_TREE_NODES = 250
const MAX_MULTILINE_PREVIEW = 64
const DEFAULT_OPEN_DEPTH = 1
const MAX_TREE_DEPTH = 12

export type TreeDisplayNode =
  | {
      readonly kind: 'container'
      readonly path: string
      readonly keyLabel: string
      readonly summaryLabel: string
      readonly embeddedJson: boolean
      readonly isOpen: boolean
      readonly children: readonly TreeDisplayNode[]
    }
  | {
      readonly kind: 'multiline'
      readonly path: string
      readonly keyLabel: string
      readonly preview: string
      readonly lineCount: number
      readonly fullText: string
      readonly isOpen: boolean
    }
  | {
      readonly kind: 'primitive'
      readonly path: string
      readonly keyLabel: string
      readonly value: unknown
    }

function collectInitialOpenPaths(value: unknown, path: string, depth: number, open: Set<string>) {
  if (depth > DEFAULT_OPEN_DEPTH) return
  const embedded = tryParseEmbeddedJson(value)
  const target = embedded ?? (value !== null && typeof value === 'object' ? value : null)
  if (!target) return
  open.add(path)
  if (depth === DEFAULT_OPEN_DEPTH) return
  if (Array.isArray(target)) {
    for (let index = 0; index < target.length; index += 1) {
      collectInitialOpenPaths(target[index], `${path}[${String(index)}]`, depth + 1, open)
    }
    return
  }
  for (const [key, entryValue] of Object.entries(target)) {
    collectInitialOpenPaths(entryValue, `${path}.${key}`, depth + 1, open)
  }
}

export function createInitialOpenPaths(value: object) {
  const open = new Set<string>()
  collectInitialOpenPaths(value, 'root', 0, open)
  return open
}

function containerEntries(container: object) {
  const isArray = Array.isArray(container)
  const entries: readonly (readonly [string, unknown])[] = isArray
    ? container.map((item, index) => [`[${String(index)}]`, item] as const)
    : Object.entries(container)
  return { isArray, entries }
}

function buildMultilineNode(
  path: string,
  keyLabel: string,
  value: string,
  openPaths: ReadonlySet<string>,
) {
  const lines = value.split('\n')
  const firstLine = lines[0] ?? ''
  const preview =
    firstLine.length > MAX_MULTILINE_PREVIEW
      ? `${firstLine.slice(0, MAX_MULTILINE_PREVIEW)}...`
      : firstLine
  const node: TreeDisplayNode = {
    kind: 'multiline',
    path,
    keyLabel,
    preview,
    lineCount: lines.length,
    fullText: value,
    isOpen: openPaths.has(path),
  }
  return node
}

function buildSingleTreeNode(
  keyLabel: string,
  value: unknown,
  path: string,
  depth: number,
  openPaths: ReadonlySet<string>,
  counter: { count: number; truncated: boolean },
) {
  const embedded = depth < MAX_TREE_DEPTH ? tryParseEmbeddedJson(value) : null
  const container = embedded ?? (value !== null && typeof value === 'object' ? value : null)
  if (container && depth < MAX_TREE_DEPTH) {
    const { isArray, entries } = containerEntries(container)
    const isOpen = openPaths.has(path)
    const unit = isArray
      ? entries.length === 1
        ? 'item'
        : 'items'
      : entries.length === 1
        ? 'key'
        : 'keys'
    const summaryLabel = isArray
      ? `[${String(entries.length)} ${unit}]`
      : `{${String(entries.length)} ${unit}}`
    const children = isOpen
      ? buildTreeNodes(entries, path, isArray, depth + 1, openPaths, counter)
      : []
    const node: TreeDisplayNode = {
      kind: 'container',
      path,
      keyLabel,
      summaryLabel,
      embeddedJson: embedded !== null,
      isOpen,
      children,
    }
    return node
  }
  if (typeof value === 'string' && value.includes('\n')) {
    return buildMultilineNode(path, keyLabel, value, openPaths)
  }
  const node: TreeDisplayNode = { kind: 'primitive', path, keyLabel, value }
  return node
}

function buildTreeNodes(
  entries: readonly (readonly [string, unknown])[],
  parentPath: string,
  parentIsArray: boolean,
  depth: number,
  openPaths: ReadonlySet<string>,
  counter: { count: number; truncated: boolean },
) {
  const nodes: TreeDisplayNode[] = []
  for (const [keyLabel, value] of entries) {
    if (counter.count >= MAX_RENDERED_TREE_NODES) {
      counter.truncated = true
      break
    }
    counter.count += 1
    const path = parentIsArray ? `${parentPath}${keyLabel}` : `${parentPath}.${keyLabel}`
    nodes.push(buildSingleTreeNode(keyLabel, value, path, depth, openPaths, counter))
  }
  return nodes
}

export function buildRootTree(value: object, openPaths: ReadonlySet<string>) {
  const { isArray, entries } = containerEntries(value)
  const counter = { count: 0, truncated: false }
  const nodes = buildTreeNodes(entries, 'root', isArray, 1, openPaths, counter)
  return { nodes, truncated: counter.truncated }
}
