import type { SessionNodeId } from '@shared/types/brand'
import type { SessionTreeNode } from '@shared/types/session'
import { SESSION_TREE } from '../constants'
import type { BuildSessionTreeRowsInput, SessionTreeRow } from '../model'
import { sessionTreeNodeKey, sessionTreeParentKey } from './session-tree-node-keys'

interface SessionTreeRowBuilderContext {
  readonly activePathIds: ReadonlySet<string>
  readonly displayedChildrenByParentId: ReadonlyMap<string | null, readonly SessionTreeNode[]>
  readonly expandableChildrenByParentId: ReadonlyMap<string | null, readonly SessionTreeNode[]>
  readonly originalOrderById: ReadonlyMap<string, number>
  readonly rows: SessionTreeRow[]
}

interface PushRowsInput {
  readonly node: SessionTreeNode
  readonly visibleParentId: SessionNodeId | null
  readonly visualDepth: number
  readonly parentVisualDepth: number | null
  readonly parentJustBranched: boolean
  readonly gutterDepths: readonly number[]
  readonly siblingIndex: number
  readonly siblingCount: number
}

function appendGutterDepth(gutterDepths: readonly number[], nextDepth: number) {
  if (gutterDepths.includes(nextDepth)) {
    return gutterDepths
  }

  return [...gutterDepths, nextDepth]
}

function orderedChildren(
  children: readonly SessionTreeNode[],
  activePathIds: ReadonlySet<string>,
  originalOrderById: ReadonlyMap<string, number>,
) {
  return [...children].sort((left, right) => {
    const leftIsActivePath = activePathIds.has(sessionTreeNodeKey(left))
    const rightIsActivePath = activePathIds.has(sessionTreeNodeKey(right))
    if (leftIsActivePath !== rightIsActivePath) {
      return leftIsActivePath
        ? SESSION_TREE.TRAVERSAL.PREVIOUS_ITEM_DELTA
        : SESSION_TREE.TRAVERSAL.NEXT_ITEM_DELTA
    }

    return (
      (originalOrderById.get(sessionTreeNodeKey(left)) ?? SESSION_TREE.TRAVERSAL.FIRST_INDEX) -
      (originalOrderById.get(sessionTreeNodeKey(right)) ?? SESSION_TREE.TRAVERSAL.FIRST_INDEX)
    )
  })
}

/**
 * Looks up what a node's nearest deciding ancestor says about it. `decide` answers for a parent,
 * or returns undefined to ask that parent's own parent; `atRoot` is the answer when none decides.
 * Every node passed on the way up shares the answer, so asking for a whole Session costs one step
 * per node: a Session without branches is one path of thousands of nodes.
 */
function createAncestorLookup<TAnswer>(input: {
  readonly nodeById: ReadonlyMap<string, SessionTreeNode>
  readonly decide: (parent: SessionTreeNode) => TAnswer | undefined
  readonly atRoot: TAnswer
}) {
  const answerById = new Map<string, TAnswer>()

  return (node: SessionTreeNode) => {
    const passedIds: string[] = []
    let answer: TAnswer | undefined
    let current: SessionTreeNode | undefined = node

    while (current && answer === undefined) {
      const currentId = sessionTreeNodeKey(current)
      const parentId = sessionTreeParentKey(current)
      const parent = parentId ? input.nodeById.get(parentId) : undefined
      // An answer can be null, so only a missing one asks further up.
      answer = answerById.get(currentId)
      if (answer === undefined) {
        passedIds.push(currentId)
        answer = parent ? input.decide(parent) : undefined
      }
      current = parent
    }

    const settled = answer === undefined ? input.atRoot : answer
    for (const id of passedIds) {
      answerById.set(id, settled)
    }
    return settled
  }
}

function appendChild(
  childrenByParentId: Map<string | null, SessionTreeNode[]>,
  parentId: SessionNodeId | null,
  child: SessionTreeNode,
) {
  const parentMapKey = parentId ? String(parentId) : null
  const children = childrenByParentId.get(parentMapKey) ?? []
  children.push(child)
  childrenByParentId.set(parentMapKey, children)
}

function buildChildrenByVisibleParent(input: {
  readonly nodes: readonly SessionTreeNode[]
  readonly nodeById: ReadonlyMap<string, SessionTreeNode>
}) {
  const visibleNodeIdSet = new Set(input.nodes.map(sessionTreeNodeKey))
  const childrenByParentId = new Map<string | null, SessionTreeNode[]>()
  const nearestVisibleParentId = createAncestorLookup<SessionNodeId | null>({
    nodeById: input.nodeById,
    decide: (parent) => (visibleNodeIdSet.has(sessionTreeNodeKey(parent)) ? parent.id : undefined),
    atRoot: null,
  })

  for (const node of input.nodes) {
    appendChild(childrenByParentId, nearestVisibleParentId(node), node)
  }

  return childrenByParentId
}

function childVisualDepth(input: {
  readonly parentVisualDepth: number
  readonly childCount: number
  readonly parentJustBranched: boolean
}) {
  if (input.childCount > SESSION_TREE.TRAVERSAL.NEXT_ITEM_DELTA) {
    return input.parentVisualDepth + SESSION_TREE.TRAVERSAL.NEXT_ITEM_DELTA
  }

  if (input.parentJustBranched && input.parentVisualDepth > SESSION_TREE.LAYOUT.ROOT_VISUAL_DEPTH) {
    return input.parentVisualDepth + SESSION_TREE.TRAVERSAL.NEXT_ITEM_DELTA
  }

  return input.parentVisualDepth
}

function getOrderedChildren(
  context: SessionTreeRowBuilderContext,
  childrenByParentId: ReadonlyMap<string | null, readonly SessionTreeNode[]>,
  parentId: SessionNodeId | null,
) {
  return orderedChildren(
    childrenByParentId.get(parentId ? String(parentId) : null) ?? [],
    context.activePathIds,
    context.originalOrderById,
  )
}

function appendSessionTreeRow(input: {
  readonly context: SessionTreeRowBuilderContext
  readonly row: PushRowsInput
  readonly displayedChildren: readonly SessionTreeNode[]
  readonly expandableChildren: readonly SessionTreeNode[]
  readonly hasNextSibling: boolean
}) {
  input.context.rows.push({
    node: input.row.node,
    visibleParentId: input.row.visibleParentId,
    visualDepth: input.row.visualDepth,
    parentVisualDepth: input.row.parentVisualDepth,
    gutterDepths: input.row.gutterDepths,
    hasPreviousSibling: input.row.siblingIndex > SESSION_TREE.TRAVERSAL.FIRST_INDEX,
    hasNextSibling: input.hasNextSibling,
    hasDisplayedChildren: input.displayedChildren.length > SESSION_TREE.TRAVERSAL.FIRST_INDEX,
    hasExpandableChildren: input.expandableChildren.length > SESSION_TREE.TRAVERSAL.FIRST_INDEX,
    expandableChildCount: input.expandableChildren.length,
  })
}

function nextChildTraversal(input: {
  readonly row: PushRowsInput
  readonly displayedChildren: readonly SessionTreeNode[]
  readonly hasNextSibling: boolean
}) {
  const siblingRailDepth = input.row.parentVisualDepth ?? input.row.visualDepth
  const gutterDepths = input.hasNextSibling
    ? appendGutterDepth(input.row.gutterDepths, siblingRailDepth)
    : input.row.gutterDepths

  return {
    gutterDepths,
    parentJustBranched: input.displayedChildren.length > SESSION_TREE.TRAVERSAL.NEXT_ITEM_DELTA,
    visualDepth: childVisualDepth({
      parentVisualDepth: input.row.visualDepth,
      childCount: input.displayedChildren.length,
      parentJustBranched: input.row.parentJustBranched,
    }),
  }
}

/** Appends the node's row and returns its displayed children, in order, as the rows below it. */
function pushRow(context: SessionTreeRowBuilderContext, input: PushRowsInput) {
  const displayedChildren = getOrderedChildren(
    context,
    context.displayedChildrenByParentId,
    input.node.id,
  )
  const expandableChildren = getOrderedChildren(
    context,
    context.expandableChildrenByParentId,
    input.node.id,
  )
  const hasNextSibling =
    input.siblingIndex < input.siblingCount - SESSION_TREE.TRAVERSAL.NEXT_ITEM_DELTA
  appendSessionTreeRow({
    context,
    row: input,
    displayedChildren,
    expandableChildren,
    hasNextSibling,
  })

  const next = nextChildTraversal({ row: input, displayedChildren, hasNextSibling })
  return displayedChildren.map((child, index) => {
    const row: PushRowsInput = {
      node: child,
      visibleParentId: input.node.id,
      visualDepth: next.visualDepth,
      parentVisualDepth: input.visualDepth,
      parentJustBranched: next.parentJustBranched,
      gutterDepths: next.gutterDepths,
      siblingIndex: index,
      siblingCount: displayedChildren.length,
    }
    return row
  })
}

/**
 * Depth-first with its own stack, never by recursion: a Session without branches is one chain, so
 * recursion goes one call deeper per node and a long Session overflows the call stack.
 */
function pushRows(context: SessionTreeRowBuilderContext, roots: readonly PushRowsInput[]) {
  const pending = [...roots].reverse()
  let next = pending.pop()
  while (next) {
    for (const child of pushRow(context, next).reverse()) {
      pending.push(child)
    }
    next = pending.pop()
  }
}

function buildRowBuilderContext(input: BuildSessionTreeRowsInput) {
  const nodeById = new Map(input.nodes.map((node) => [sessionTreeNodeKey(node), node]))
  const expandedNodeIdSet = new Set(input.expandedNodeIds.map(String))
  const isHiddenByCollapsedAncestor = createAncestorLookup({
    nodeById,
    decide: (parent) => (expandedNodeIdSet.has(sessionTreeNodeKey(parent)) ? undefined : true),
    atRoot: false,
  })
  const displayedNodes = input.filteredNodes.filter((node) => !isHiddenByCollapsedAncestor(node))

  const context: SessionTreeRowBuilderContext = {
    activePathIds: input.activePathIds,
    displayedChildrenByParentId: buildChildrenByVisibleParent({ nodes: displayedNodes, nodeById }),
    expandableChildrenByParentId: buildChildrenByVisibleParent({
      nodes: input.filteredNodes,
      nodeById,
    }),
    originalOrderById: new Map(input.nodes.map((node, index) => [sessionTreeNodeKey(node), index])),
    rows: [],
  }
  return context
}

export function getVisibleSessionTreeRows(input: BuildSessionTreeRowsInput) {
  const context = buildRowBuilderContext(input)
  const roots = getOrderedChildren(context, context.displayedChildrenByParentId, null)

  pushRows(
    context,
    roots.map((root, index) => ({
      node: root,
      visibleParentId: null,
      visualDepth: SESSION_TREE.LAYOUT.ROOT_VISUAL_DEPTH,
      parentVisualDepth: null,
      parentJustBranched: roots.length > SESSION_TREE.TRAVERSAL.NEXT_ITEM_DELTA,
      gutterDepths: [],
      siblingIndex: index,
      siblingCount: roots.length,
    })),
  )

  return context.rows
}

export function getVisibleSessionTreeNodes(
  nodes: readonly SessionTreeNode[],
  expandedNodeIds: readonly SessionNodeId[],
) {
  const result: readonly SessionTreeNode[] = getVisibleSessionTreeRows({
    nodes,
    filteredNodes: nodes,
    expandedNodeIds,
    activePathIds: new Set(),
  }).map((row) => row.node)
  return result
}
