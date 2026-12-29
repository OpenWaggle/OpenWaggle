import type { SessionId } from '@shared/types/brand'
import type {
  InlineVisualizationFrameEndReason,
  InlineVisualizationFrameError,
  InlineVisualizationReadResult,
} from '@shared/types/inline-visualization'
import {
  type VisualizationCheckAppearance,
  type VisualizationCheckBrowser,
  type VisualizationCheckFinding,
  type VisualizationCheckRender,
  type VisualizationCheckResult,
  VISUALIZATION_CHECK_DEFAULT_WIDTHS,
} from '@shared/types/inline-visualization-check'
import {
  lucideRuntimeScriptAsset,
  visualizationDocumentContentLineOffset,
} from '../../inline-visualization-frame-document'
import { sha256 } from '../platform/hashing'
import { createLocalNetworkRequestCheck } from '../../platform/local-network-request-check'
import {
  blankFinding,
  distinctErrors,
  errorFindings,
  frameEndFinding,
  sourceErrorFinding,
  unreadableSourceFinding,
} from './visualization-check-findings'
import type { VisualizationCheckBrowserLease } from './visualization-check-browser-lease'
import {
  DEFAULT_VISUALIZATION_CHECK_TIMING,
  type RenderedVisualization,
  renderVisualization,
  type VisualizationCheckTiming,
} from './visualization-check-render'
import type { CheckServedResponse } from './visualization-check-routing'
import {
  filenameFinding,
  staticVisualizationFindings,
  visualizationReferenceLine,
} from './visualization-check-static'

const MAX_WIDTHS = 6
const MIN_WIDTH = 240
const MAX_WIDTH = 2_000
const RENDER_CONCURRENCY = 3
const EMPTY_SHA256 = sha256('', 'hex')
const NO_RENDERS: readonly RenderedVisualization[] = []
const DEFAULT_APPEARANCES: readonly VisualizationCheckAppearance[] = ['light', 'dark']

export interface VisualizationCheckEngineRequest {
  readonly sessionId: SessionId
  readonly sourcePath: string
  readonly title?: string
  readonly mode?: 'wide'
  readonly widths?: readonly number[]
  readonly appearances?: readonly VisualizationCheckAppearance[]
}

export interface VisualizationCheckEngineDependencies {
  /** The Host's headless browser, or why there is none yet; never waits for a download. */
  readonly acquireBrowser: () => Promise<VisualizationCheckBrowserLease>
  /** Reads the source with a transcript reference's authorization (inline-visualization-source-read.ts). */
  readonly readSource: (request: {
    readonly sessionId: SessionId
    readonly sourcePath: string
  }) => Promise<InlineVisualizationReadResult>
  /** Whether a request URL reaches the person's computer or local network, after resolving its host. */
  readonly reachesLocalNetwork?: (url: string) => Promise<boolean>
  readonly timing?: VisualizationCheckTiming
  /** Test seam: answers requests to the public web without the network. */
  readonly answerPublicRequest?: (url: string) => CheckServedResponse | null
}

function unreadableResult(
  request: VisualizationCheckEngineRequest,
  reason: Extract<InlineVisualizationReadResult, { readonly status: 'unavailable' }>['reason'],
  browser: VisualizationCheckBrowser,
) {
  const filename = filenameFinding(request.sourcePath)
  const finding = unreadableSourceFinding(reason)
  const result: VisualizationCheckResult = {
    status: 'failed',
    sourceSha256: EMPTY_SHA256,
    findings: filename === null ? [finding] : [filename, finding],
    errors: [],
    renders: [],
    browser,
  }
  return result
}

function boundedWidths(widths: readonly number[] | undefined) {
  const requested = widths ?? VISUALIZATION_CHECK_DEFAULT_WIDTHS
  const valid = requested
    .filter((width) => Number.isInteger(width) && width >= MIN_WIDTH && width <= MAX_WIDTH)
    .slice(0, MAX_WIDTHS)
  return valid.length === 0 ? [...VISUALIZATION_CHECK_DEFAULT_WIDTHS] : [...new Set(valid)]
}

function browserState(lease: VisualizationCheckBrowserLease) {
  if (lease.state === 'ready') return { state: 'ready' } as const
  if (lease.state === 'installing') {
    return { state: 'installing', progress: lease.progress } satisfies VisualizationCheckBrowser
  }
  return { state: 'unavailable', reason: lease.reason } satisfies VisualizationCheckBrowser
}

async function mapInBatches<T, R>(
  items: readonly T[],
  limit: number,
  work: (item: T) => Promise<R>,
) {
  const results: R[] = []
  for (let start = 0; start < items.length; start += limit) {
    const batch = items.slice(start, start + limit)
    results.push(...(await Promise.all(batch.map(work))))
  }
  return results
}

function renderOf(rendered: RenderedVisualization) {
  const contentHeight = Math.max(
    0,
    Math.ceil(rendered.snapshot?.height ?? rendered.probe?.scrollHeight ?? 0),
  )
  const screenshot =
    rendered.screenshotBase64 === undefined ? {} : { screenshotBase64: rendered.screenshotBase64 }
  return {
    width: rendered.width,
    appearance: rendered.appearance,
    contentHeight,
    ...screenshot,
  } satisfies VisualizationCheckRender
}

/** An error's line in the file the agent wrote: the document puts its own lines before it. */
function inSourceLines(error: InlineVisualizationFrameError) {
  if (error.line === undefined) return error
  const offset = visualizationDocumentContentLineOffset()
  const { line, ...rest } = error
  return line > offset ? { ...rest, line: line - offset } : rest
}

function errorsOf(renders: readonly RenderedVisualization[]) {
  return distinctErrors(
    renders.flatMap((rendered) => [
      ...(rendered.snapshot?.errors ?? []).map(inSourceLines),
      ...rendered.requestErrors,
    ]),
  )
}

/**
 * Why the host would end the frame in some render: it said so, or the page that watches it stopped
 * answering (the frame hung so hard that its watcher did too).
 */
function firstEnd(renders: readonly RenderedVisualization[]) {
  for (const rendered of renders) {
    const reason: InlineVisualizationFrameEndReason | null | undefined =
      rendered.snapshot === null ? 'unresponsive' : rendered.snapshot.endReason
    if (reason !== null) return reason
  }
  return null
}

function renderFindings(renders: readonly RenderedVisualization[]) {
  const findings: VisualizationCheckFinding[] = []
  const ended = firstEnd(renders)
  if (ended !== null) findings.push(frameEndFinding(ended))
  const sourceError = renders.find((rendered) => rendered.snapshot?.sourceError)?.snapshot
    ?.sourceError
  if (sourceError) findings.push(sourceErrorFinding(sourceError))
  if (ended === null) {
    for (const rendered of renders) {
      const finding = blankFinding(
        Math.ceil(rendered.snapshot?.height ?? rendered.probe?.scrollHeight ?? 0),
        rendered.probe?.painted ?? false,
      )
      if (finding !== null) {
        findings.push(finding)
        break
      }
    }
  }
  return findings
}

function withoutDuplicates(findings: readonly VisualizationCheckFinding[]) {
  const seen = new Set<string>()
  return findings.filter((finding) => {
    const key = `${finding.code}\u0000${finding.message}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/**
 * The Visualization check (ADR 0111): reads the source with a transcript reference's
 * authorization, runs the static rules, and when the Host's browser is ready renders the fragment
 * in the transcript frame's document, network rules and frame rules at each width and appearance.
 * It never throws: a source it cannot read or a browser that is not ready is in the result.
 */
export function makeVisualizationCheckEngine(dependencies: VisualizationCheckEngineDependencies) {
  const reachesLocalNetwork = dependencies.reachesLocalNetwork ?? createLocalNetworkRequestCheck()
  const timing = dependencies.timing ?? DEFAULT_VISUALIZATION_CHECK_TIMING

  async function check(request: VisualizationCheckEngineRequest) {
    const source = await dependencies.readSource({
      sessionId: request.sessionId,
      sourcePath: request.sourcePath,
    })
    if (source.status !== 'loaded') {
      return unreadableResult(request, source.reason, {
        state: 'unavailable',
        reason: 'Source was not readable, so the browser was not started.',
      })
    }
    const lease = await dependencies.acquireBrowser()
    const reference = visualizationReferenceLine({
      sourcePath: request.sourcePath,
      ...(request.title === undefined ? {} : { title: request.title }),
      ...(request.mode === undefined ? {} : { mode: request.mode }),
    })
    const staticFindings = [
      ...staticVisualizationFindings({
        sourcePath: request.sourcePath,
        contents: source.contents,
        sizeBytes: source.sizeBytes,
      }),
      ...(reference.finding === undefined ? [] : [reference.finding]),
    ]
    const rendered = await renderSafely(lease, source.contents, request)
    const errors = errorsOf(rendered.renders)
    const findings = withoutDuplicates([
      ...staticFindings,
      ...errorFindings(errors),
      ...renderFindings(rendered.renders),
    ])
    const failed = findings.some((finding) => finding.severity === 'failure')
    const ended = firstEnd(rendered.renders)
    return {
      status: failed ? 'failed' : rendered.completed ? 'clean' : 'static-only',
      sourceSha256: sha256(source.contents, 'hex'),
      findings,
      errors,
      ...(ended === null ? {} : { wouldEnd: ended }),
      renders: rendered.renders.map(renderOf),
      browser: rendered.browser,
      ...(failed || reference.line === undefined ? {} : { referenceLine: reference.line }),
    } satisfies VisualizationCheckResult
  }

  async function renderSafely(
    lease: VisualizationCheckBrowserLease,
    contents: string,
    request: VisualizationCheckEngineRequest,
  ) {
    if (lease.state !== 'ready') {
      return { renders: NO_RENDERS, browser: browserState(lease), completed: false }
    }
    try {
      return {
        renders: await renderAll(lease, contents, request),
        browser: browserState(lease),
        completed: true,
      }
    } catch (error) {
      const reason = `The check browser stopped while rendering: ${error instanceof Error ? error.message : String(error)}`
      return {
        renders: NO_RENDERS,
        browser: { state: 'unavailable', reason } satisfies VisualizationCheckBrowser,
        completed: false,
      }
    }
  }

  async function renderAll(
    lease: Extract<VisualizationCheckBrowserLease, { readonly state: 'ready' }>,
    contents: string,
    request: VisualizationCheckEngineRequest,
  ) {
    const lucide = await lucideRuntimeScriptAsset()
    const widths = boundedWidths(request.widths)
    const appearances = request.appearances?.length ? request.appearances : DEFAULT_APPEARANCES
    const jobs = appearances.flatMap((appearance) => widths.map((width) => ({ appearance, width })))
    const renders = await mapInBatches(jobs, RENDER_CONCURRENCY, (job) =>
      renderVisualization(
        {
          browser: lease.browser,
          width: job.width,
          appearance: job.appearance,
          contents,
          lucide,
          timing,
          reachesLocalNetwork,
          ...(dependencies.answerPublicRequest === undefined
            ? {}
            : { answerPublicRequest: dependencies.answerPublicRequest }),
        },
        crypto.randomUUID(),
      ),
    )
    return renders
  }

  return { check }
}
