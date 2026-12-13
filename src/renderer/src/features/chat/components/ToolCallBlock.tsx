import type { JsonObject } from '@shared/types/json'
import { hasConcreteToolOutput } from '@shared/utils/tool-result-state'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import {
  type EditDiffData,
  getEditDiff,
  getEditExtraOutput,
} from '@/features/chat/lib/edit-tool-result'
import { parseToolArgs } from '@/features/chat/lib/tool-args'
import {
  buildTailPreview,
  getResultError,
  getStringArg,
  getToolResultDetails,
  getToolResultText,
  type ToolCallResultPayload,
} from '@/features/chat/lib/tool-call-block'
import { resolveActionText } from '@/features/chat/lib/tool-display'
import { type ToolKind, toolKind } from '@/features/chat/lib/tool-kind'
import type { SessionsToolTarget } from '@/features/chat/lib/tool-labels-sessions'
import { webSearchLimit } from '@/features/chat/lib/tool-labels-web'
import { EditRowDiff } from './EditRowDiff'
import { CollapsedToolPreview, ToolCallHeader } from './ToolCallBlockChrome'
import { CopyButton, ToolArgs, ToolResult } from './ToolCallBlockParts'

interface ToolCallBlockProps {
  name: string
  args: string
  state: string
  result?: ToolCallResultPayload
  isStreaming?: boolean
  /** Pi kept no result for this call, as for the calls a script makes (`ctx.executeTool()`). */
  resultNotRecorded?: boolean
  /** A hive-tool row's Session, as the Hive knows it, and the controls its header carries. */
  hive?: ToolCallHiveContext
}

interface ToolCallHiveContext {
  readonly target: SessionsToolTarget | null
  readonly headerAddon: ReactNode
}

interface ToolCallViewModelInput {
  readonly name: string
  readonly args: string
  readonly state: string
  readonly result: ToolCallResultPayload | undefined
  readonly isStreaming: boolean
  readonly expanded: boolean
  readonly sessionTarget: SessionsToolTarget | null
}

export interface ToolCallViewModel {
  readonly actionText: string
  readonly awaitingResult: boolean
  readonly command: string | null
  readonly diff: EditDiffData | null
  readonly failedOutputPreview: string
  readonly hasConcreteResult: boolean
  readonly isError: boolean
  readonly isRunning: boolean
  readonly kind: ToolKind
  /** A web search that found a service at its limit. */
  readonly limit: ReturnType<typeof webSearchLimit>
  readonly liveOutputPreview: string
  readonly parsedArgs: JsonObject
  readonly path: string | null
  readonly resultError: string | null
  readonly resultText: string
}

function isToolRunning(
  state: string,
  result: ToolCallResultPayload | undefined,
  isStreaming: boolean,
) {
  return isStreaming && (state === 'input-streaming' || state === 'executing' || !result)
}

function shouldReadResultText(
  result: ToolCallResultPayload | undefined,
  expanded: boolean,
  isRunning: boolean,
  isError: boolean,
) {
  return result !== undefined && (expanded || isRunning || isError)
}

function previewText(enabled: boolean, text: string) {
  return enabled && text.trim() ? buildTailPreview(text) : ''
}

function readableResultText(
  result: ToolCallResultPayload | undefined,
  expanded: boolean,
  isRunning: boolean,
  isError: boolean,
) {
  if (!result || !shouldReadResultText(result, expanded, isRunning, isError)) {
    return ''
  }
  return getToolResultText(result.content)
}

function buildToolCallViewModel({
  name,
  args,
  state,
  result,
  isStreaming,
  expanded,
  sessionTarget,
}: ToolCallViewModelInput) {
  const hasConcreteResult = result
    ? result.state !== 'partial' || hasConcreteToolOutput(result.content)
    : false
  const resultError = getResultError(result)
  const isError = resultError !== null
  const isRunning = isToolRunning(state, result, isStreaming)
  const awaitingResult = (!result || !hasConcreteResult) && !isRunning
  const parsedArgs = parseToolArgs(args)
  const diff = result && !isError ? getEditDiff(result.content, name) : null
  const resultText = readableResultText(result, expanded, isRunning, isError)
  const resultDetails = result ? getToolResultDetails(result.content) : undefined

  return {
    actionText: resolveActionText({
      name,
      args: parsedArgs,
      awaitingResult,
      isRunning,
      sessionTarget,
      resultDetails,
    }),
    awaitingResult,
    command: getStringArg(parsedArgs, 'command'),
    diff,
    failedOutputPreview: previewText(!expanded && isError, resultText),
    hasConcreteResult,
    isError,
    isRunning,
    kind: toolKind(name),
    limit: name === 'web_search' && !isRunning ? webSearchLimit(resultDetails) : null,
    parsedArgs,
    path: getStringArg(parsedArgs, 'path'),
    resultError,
    resultText,
    liveOutputPreview: previewText(isRunning, resultText),
  } satisfies ToolCallViewModel
}

export function ToolCallBlock({
  name,
  args,
  state,
  result,
  isStreaming = false,
  resultNotRecorded = false,
  hive,
}: ToolCallBlockProps) {
  const [expanded, setExpanded] = useState(false)
  const startTime = useRef<number | null>(null)
  const [duration, setDuration] = useState(0)
  const view = buildToolCallViewModel({
    name,
    args,
    state,
    result,
    isStreaming,
    expanded,
    sessionTarget: hive?.target ?? null,
  })

  useEffect(() => {
    if (view.isRunning && !startTime.current) {
      startTime.current = Date.now()
    }
    if (!view.isRunning && startTime.current) {
      setDuration(Date.now() - startTime.current)
      startTime.current = null
    }
  }, [view.isRunning])

  return (
    <div className="group/tool">
      <ToolCallHeader
        expanded={expanded}
        duration={duration}
        result={result}
        view={view}
        onToggleExpanded={() => setExpanded(!expanded)}
        addon={hive?.headerAddon}
      />
      <CollapsedToolPreview view={view} expanded={expanded} />
      {expanded && (
        <ExpandedToolDetails
          name={name}
          args={args}
          result={result}
          view={view}
          resultNotRecorded={resultNotRecorded}
        />
      )}
    </div>
  )
}

function ExpandedToolDetails({
  name,
  args,
  result,
  view,
  resultNotRecorded,
}: {
  readonly name: string
  readonly args: string
  readonly result: ToolCallResultPayload | undefined
  readonly view: ToolCallViewModel
  readonly resultNotRecorded: boolean
}) {
  if (view.diff) {
    return (
      <EditRowDiff
        diff={view.diff}
        path={view.path}
        args={args}
        output={result ? getEditExtraOutput(result.content, view.path) : ''}
      />
    )
  }
  return (
    <div className="ml-5 mt-1 rounded-md border border-border bg-bg-secondary/50 overflow-hidden">
      <ExpandedCopyActions args={args} view={view} />
      <div className="px-3 py-2">
        <div className="text-sm text-text-tertiary mb-1">Arguments</div>
        <ToolArgs name={name} args={view.parsedArgs} rawArgs={args} path={view.path} />
      </div>
      {resultNotRecorded ? (
        !view.isError && (
          <p className="border-t border-border px-3 py-2 text-xs text-text-muted">
            Result not recorded
          </p>
        )
      ) : (
        <ExpandedResultSection name={name} result={result} view={view} />
      )}
      <ExpandedErrorSection name={name} result={result} view={view} />
    </div>
  )
}

function ExpandedCopyActions({
  args,
  view,
}: {
  readonly args: string
  readonly view: ToolCallViewModel
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
      <CopyButton label="Copy args" value={args} />
      {view.path && <CopyButton label="Copy path" value={view.path} />}
      {view.command && <CopyButton label="Copy command" value={view.command} />}
      {view.resultText && <CopyButton label="Copy output" value={view.resultText} />}
    </div>
  )
}

function ExpandedResultSection({
  name,
  result,
  view,
}: {
  readonly name: string
  readonly result: ToolCallResultPayload | undefined
  readonly view: ToolCallViewModel
}) {
  if (!view.hasConcreteResult || !result || view.isError) {
    return null
  }
  return (
    <div className="border-t border-border px-3 py-2">
      <div className="text-sm text-text-tertiary mb-1">Result</div>
      <ToolResult content={result.content} isError={view.isError} name={name} path={view.path} />
    </div>
  )
}

function ExpandedErrorSection({
  name,
  result,
  view,
}: {
  readonly name: string
  readonly result: ToolCallResultPayload | undefined
  readonly view: ToolCallViewModel
}) {
  if (!result || !view.isError) {
    return null
  }
  return (
    <div role="alert" className="border-t border-border px-3 py-2">
      <div className="text-sm text-text-tertiary mb-1">Error</div>
      <ToolResult
        content={view.resultError ?? result.content}
        isError
        name={name}
        path={view.path}
      />
    </div>
  )
}
