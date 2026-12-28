import { useState } from 'react'
import { tryParseEmbeddedJson } from '@/shared/lib/structured-json'
import {
  buildRootTree,
  createInitialOpenPaths,
  MAX_RENDERED_TREE_NODES,
  type TreeDisplayNode,
} from '../lib/structured-json-tree'
import type { UserMessagePreviewHost } from '../lib/user-message-preview-host-types'

const MAX_INLINE_STRING_PREVIEW = 96
const TREE_META_TAG_CLASS =
  'ml-1.5 inline-flex items-center rounded bg-bg-tertiary px-1.5 py-0.5 font-sans text-xs leading-none text-text-tertiary'

function TreeKeyLabel({ label }: { readonly label: string }) {
  return (
    <>
      <span className="font-medium text-text-secondary">{label}</span>
      <span className="text-text-muted">:</span>{' '}
    </>
  )
}

function PrimitiveLeafValue({ value }: { readonly value: unknown }) {
  if (typeof value === 'string') {
    const truncated =
      value.length > MAX_INLINE_STRING_PREVIEW
        ? `${value.slice(0, MAX_INLINE_STRING_PREVIEW)}...`
        : value
    return <span className="text-text-primary">&quot;{truncated}&quot;</span>
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return <span className="font-medium text-accent">{String(value)}</span>
  }
  if (value === null || value === undefined) {
    return <span className="italic text-text-muted">{value === null ? 'null' : 'undefined'}</span>
  }
  return <span className="text-text-secondary">{JSON.stringify(value) ?? ''}</span>
}

function TreeNodeList({
  nodes,
  host,
  onToggle,
}: {
  readonly nodes: readonly TreeDisplayNode[]
  readonly host: UserMessagePreviewHost
  readonly onToggle: (path: string) => void
}) {
  const { Button, cn, icons } = host
  const { ChevronRight } = icons

  return nodes.map((node) => {
    if (node.kind === 'primitive') {
      return (
        <div
          key={node.path}
          className="flex items-start gap-1 rounded px-1 py-0.5 hover:bg-bg-hover"
        >
          <span className="size-4 shrink-0" aria-hidden="true" />
          <div className="min-w-0 flex-1 break-words [overflow-wrap:anywhere]">
            <TreeKeyLabel label={node.keyLabel} />
            <PrimitiveLeafValue value={node.value} />
          </div>
        </div>
      )
    }

    if (node.kind === 'multiline') {
      return (
        <div key={node.path}>
          <div className="flex items-start gap-1 rounded px-1 py-0.5 hover:bg-bg-hover">
            <Button
              variant="unstyled"
              type="button"
              aria-label={`${node.isOpen ? 'Collapse' : 'Expand'} ${node.keyLabel}`}
              aria-expanded={node.isOpen}
              onClick={() => onToggle(node.path)}
              className="mt-0.5 grid size-4 shrink-0 place-items-center text-text-muted hover:text-text-primary"
            >
              <ChevronRight
                className={cn('size-3 transition-transform', node.isOpen && 'rotate-90')}
              />
            </Button>
            <div className="min-w-0 flex-1 break-words [overflow-wrap:anywhere]">
              <TreeKeyLabel label={node.keyLabel} />
              <span className="text-text-primary">&quot;{node.preview}&quot;</span>
              <span className={TREE_META_TAG_CLASS}>{node.lineCount} lines</span>
            </div>
          </div>
          {node.isOpen ? (
            <div className="my-1.5 ml-5 whitespace-pre-wrap break-words rounded-md border border-border bg-bg-secondary px-3 py-2.5 font-sans text-xs leading-relaxed text-text-primary [overflow-wrap:anywhere]">
              {node.fullText}
            </div>
          ) : null}
        </div>
      )
    }

    return (
      <div key={node.path}>
        <div className="flex items-start gap-1 rounded px-1 py-0.5 hover:bg-bg-hover">
          <Button
            variant="unstyled"
            type="button"
            aria-label={`${node.isOpen ? 'Collapse' : 'Expand'} ${node.keyLabel}`}
            aria-expanded={node.isOpen}
            onClick={() => onToggle(node.path)}
            className="mt-0.5 grid size-4 shrink-0 place-items-center text-text-muted hover:text-text-primary"
          >
            <ChevronRight
              className={cn('size-3 transition-transform', node.isOpen && 'rotate-90')}
            />
          </Button>
          <div className="min-w-0 flex-1 break-words [overflow-wrap:anywhere]">
            <TreeKeyLabel label={node.keyLabel} />
            <span className="text-text-tertiary">{node.summaryLabel}</span>
            {node.embeddedJson ? <span className={TREE_META_TAG_CLASS}>embedded JSON</span> : null}
          </div>
        </div>
        {node.isOpen && node.children.length > 0 ? (
          <div className="ml-3 border-l border-border-light/60 pl-2">
            <TreeNodeList nodes={node.children} host={host} onToggle={onToggle} />
          </div>
        ) : null}
      </div>
    )
  })
}

/** Compact interactive JSON tree with embedded-JSON unwrapping and a bounded node cap. */
export function UserMessageJsonTree({
  value,
  host,
  className,
}: {
  readonly value: object
  readonly host: UserMessagePreviewHost
  readonly className?: string
}) {
  const [openPaths, setOpenPaths] = useState(() =>
    createInitialOpenPaths(value, tryParseEmbeddedJson),
  )

  function togglePath(path: string) {
    setOpenPaths((previous) => {
      const next = new Set(previous)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  }

  const { nodes, truncated } = buildRootTree(value, openPaths, tryParseEmbeddedJson)
  const { cn } = host

  return (
    <div
      data-structured-json-tree
      className={cn(
        'syntax-typography overflow-auto p-3 text-text-secondary',
        className ?? 'max-h-80',
      )}
    >
      <TreeNodeList nodes={nodes} host={host} onToggle={togglePath} />
      {truncated ? (
        <div className="mt-2 border-t border-border pt-2 font-sans text-xs text-text-muted">
          Tree display capped at {MAX_RENDERED_TREE_NODES} nodes. Switch to Source for the full
          JSON.
        </div>
      ) : null}
    </div>
  )
}
