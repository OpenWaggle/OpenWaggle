export const MAX_RENDERED_TREE_NODES = 250
const MAX_MULTILINE_PREVIEW = 64
const DEFAULT_OPEN_DEPTH = 1
const MAX_TREE_DEPTH = 12
const MAX_INITIAL_OPEN_SCAN = MAX_RENDERED_TREE_NODES

export type EmbeddedJsonParser = (value: unknown) => object | null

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

function countOwnKeys(target: object) {
  let count = 0
  for (const key in target) {
    if (Object.hasOwn(target, key)) count += 1
  }
  return count
}

function collectInitialOpenPaths(
  value: unknown,
  path: string,
  depth: number,
  open: Set<string>,
  parseEmbedded: EmbeddedJsonParser,
  budget: { remaining: number },
) {
  if (depth > DEFAULT_OPEN_DEPTH || budget.remaining <= 0) return
  budget.remaining -= 1
  const embedded = parseEmbedded(value)
  const target = embedded ?? (value !== null && typeof value === 'object' ? value : null)
  if (!target) return
  open.add(path)
  if (depth === DEFAULT_OPEN_DEPTH) return
  if (Array.isArray(target)) {
    const limit = Math.min(target.length, MAX_INITIAL_OPEN_SCAN)
    for (let index = 0; index < limit; index += 1) {
      collectInitialOpenPaths(
        target[index],
        `${path}[${String(index)}]`,
        depth + 1,
        open,
        parseEmbedded,
        budget,
      )
    }
    return
  }
  let seen = 0
  for (const key in target) {
    if (!Object.hasOwn(target, key)) continue
    if (seen >= MAX_INITIAL_OPEN_SCAN || budget.remaining <= 0) break
    seen += 1
    collectInitialOpenPaths(
      Reflect.get(target, key),
      `${path}.${key}`,
      depth + 1,
      open,
      parseEmbedded,
      budget,
    )
  }
}

export function createInitialOpenPaths(value: object, parseEmbedded: EmbeddedJsonParser) {
  const open = new Set<string>()
  collectInitialOpenPaths(value, 'root', 0, open, parseEmbedded, {
    remaining: MAX_INITIAL_OPEN_SCAN,
  })
  return open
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
  parseEmbedded: EmbeddedJsonParser,
  counter: { count: number; truncated: boolean },
) {
  const embedded = depth < MAX_TREE_DEPTH ? parseEmbedded(value) : null
  const container = embedded ?? (value !== null && typeof value === 'object' ? value : null)
  if (container && depth < MAX_TREE_DEPTH) {
    const isArray = Array.isArray(container)
    const length = isArray ? container.length : countOwnKeys(container)
    const isOpen = openPaths.has(path)
    const unit = isArray ? (length === 1 ? 'item' : 'items') : length === 1 ? 'key' : 'keys'
    const summaryLabel = isArray ? `[${String(length)} ${unit}]` : `{${String(length)} ${unit}}`
    const children = isOpen
      ? buildContainerChildren(container, path, depth + 1, openPaths, parseEmbedded, counter)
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

function buildContainerChildren(
  container: object,
  parentPath: string,
  depth: number,
  openPaths: ReadonlySet<string>,
  parseEmbedded: EmbeddedJsonParser,
  counter: { count: number; truncated: boolean },
) {
  const nodes: TreeDisplayNode[] = []
  if (Array.isArray(container)) {
    for (let index = 0; index < container.length; index += 1) {
      if (counter.count >= MAX_RENDERED_TREE_NODES) {
        counter.truncated = true
        break
      }
      counter.count += 1
      const keyLabel = `[${String(index)}]`
      const path = `${parentPath}${keyLabel}`
      nodes.push(
        buildSingleTreeNode(
          keyLabel,
          container[index],
          path,
          depth,
          openPaths,
          parseEmbedded,
          counter,
        ),
      )
    }
    return nodes
  }

  for (const keyLabel in container) {
    if (!Object.hasOwn(container, keyLabel)) continue
    if (counter.count >= MAX_RENDERED_TREE_NODES) {
      counter.truncated = true
      break
    }
    counter.count += 1
    const path = `${parentPath}.${keyLabel}`
    nodes.push(
      buildSingleTreeNode(
        keyLabel,
        Reflect.get(container, keyLabel),
        path,
        depth,
        openPaths,
        parseEmbedded,
        counter,
      ),
    )
  }
  return nodes
}

export function buildRootTree(
  value: object,
  openPaths: ReadonlySet<string>,
  parseEmbedded: EmbeddedJsonParser,
) {
  const counter = { count: 0, truncated: false }
  const nodes = buildContainerChildren(value, 'root', 1, openPaths, parseEmbedded, counter)
  return { nodes, truncated: counter.truncated }
}
