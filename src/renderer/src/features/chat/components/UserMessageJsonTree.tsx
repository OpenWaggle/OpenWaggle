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

function TreeKeyLabel({ label }: { readonly label: string }) {
  return (
    <>
      <span className="text-info-text">{label}</span>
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
    return <span className="text-success">&quot;{truncated}&quot;</span>
  }
  if (typeof value === 'number') {
    return <span className="text-warning">{String(value)}</span>
  }
  if (typeof value === 'boolean' || value === null) {
    return <span className="text-accent">{String(value)}</span>
  }
  if (value === undefined) {
    return <span className="text-text-muted">undefined</span>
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
  const { Button, icons } = host
  const { ChevronDown, ChevronRight } = icons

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
              aria-label={`${node.isOpen ? 'Collapse' : 'Expand'} ${node.keyLabel}`}
              aria-expanded={node.isOpen}
              onClick={() => onToggle(node.path)}
              className="mt-0.5 grid size-4 shrink-0 place-items-center text-text-muted hover:text-text-primary"
            >
              {node.isOpen ? (
                <ChevronDown className="size-3" />
              ) : (
                <ChevronRight className="size-3" />
              )}
            </Button>
            <div className="min-w-0 flex-1 break-words [overflow-wrap:anywhere]">
              <TreeKeyLabel label={node.keyLabel} />
              <span className="text-success">&quot;{node.preview}&quot;</span>
              <span className="ml-1.5 inline-flex items-center rounded-full border border-border-light bg-bg-tertiary px-1.5 font-sans text-2xs text-text-tertiary">
                {node.lineCount} lines
              </span>
            </div>
          </div>
          {node.isOpen ? (
            <div className="my-1 ml-5 whitespace-pre-wrap break-words rounded-md border border-border bg-bg-secondary px-2.5 py-2 font-sans text-xs leading-relaxed text-text-primary [overflow-wrap:anywhere]">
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
            aria-label={`${node.isOpen ? 'Collapse' : 'Expand'} ${node.keyLabel}`}
            aria-expanded={node.isOpen}
            onClick={() => onToggle(node.path)}
            className="mt-0.5 grid size-4 shrink-0 place-items-center text-text-muted hover:text-text-primary"
          >
            {node.isOpen ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
          </Button>
          <div className="min-w-0 flex-1 break-words [overflow-wrap:anywhere]">
            <TreeKeyLabel label={node.keyLabel} />
            <span className="text-text-tertiary">{node.summaryLabel}</span>
            {node.embeddedJson ? (
              <span className="ml-1.5 inline-flex items-center rounded-full border border-accent/30 bg-accent-fill/10 px-1.5 font-sans text-2xs text-accent">
                embedded JSON
              </span>
            ) : null}
          </div>
        </div>
        {node.isOpen && node.children.length > 0 ? (
          <div className="ml-3 border-l border-border pl-2">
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

  return (
    <div
      data-structured-json-tree
      className={
        className ??
        'max-h-80 overflow-auto bg-bg p-2 font-mono text-xs leading-5 text-text-secondary'
      }
    >
      <TreeNodeList nodes={nodes} host={host} onToggle={togglePath} />
      {truncated ? (
        <div className="mt-1 border-t border-border pt-1.5 font-sans text-2xs text-text-muted">
          Tree display capped at {MAX_RENDERED_TREE_NODES} nodes. Switch to Source for the full
          JSON.
        </div>
      ) : null}
    </div>
  )
}
