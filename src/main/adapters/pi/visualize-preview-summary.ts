import type { InlineVisualizationFrameError } from '@shared/types/inline-visualization'
import type {
  VisualizationCheckBrowser,
  VisualizationCheckFinding,
  VisualizationCheckRender,
  VisualizationCheckResult,
} from '@shared/types/inline-visualization-check'

const SHA_PREFIX_LENGTH = 12
const MAX_ERROR_LINES = 12
const MAX_ERROR_MESSAGE_LENGTH = 300

const END_REASON_TEXT = {
  navigated: 'the fragment navigated the frame away',
  'protocol-lost': 'the frame lost its connection to the host',
  unresponsive: 'the fragment stopped answering for ten seconds',
} as const

function browserText(browser: VisualizationCheckBrowser) {
  if (browser.state === 'ready') return 'ready (it rendered the fragment)'
  if (browser.state === 'installing') {
    const progress = browser.progress === undefined ? '' : ` (${browser.progress})`
    return `downloading${progress}. Only the static rules ran, nothing was rendered. Run the check again in a minute.`
  }
  return `unavailable: ${browser.reason}. Only the static rules ran, nothing was rendered.`
}

function findingLine(finding: VisualizationCheckFinding) {
  const line = finding.line === undefined ? '' : ` (line ${String(finding.line)})`
  return `- ${finding.severity} ${finding.code}${line}: ${finding.message}`
}

function errorLine(error: InlineVisualizationFrameError) {
  const where = error.line === undefined ? '' : ` (line ${String(error.line)})`
  const message =
    error.message.length > MAX_ERROR_MESSAGE_LENGTH
      ? `${error.message.slice(0, MAX_ERROR_MESSAGE_LENGTH)}…`
      : error.message
  const url = error.url === undefined ? '' : ` [${error.url}]`
  return `- ${error.kind}${where}: ${message}${url}`
}

function renderLabel(render: Pick<VisualizationCheckRender, 'width' | 'appearance'>) {
  return `${String(render.width)} ${render.appearance}`
}

function section(title: string, lines: readonly string[]) {
  return lines.length === 0 ? [] : [title, ...lines]
}

/**
 * What the agent reads of a check: the verdict, each finding with its fix, the errors the frame
 * reported, the content height at each width, the browser state and, when nothing failed, the
 * exact reference line. `attached` names the renders whose screenshots travel with the text.
 */
export function visualizePreviewSummary(
  result: VisualizationCheckResult,
  attached: readonly Pick<VisualizationCheckRender, 'width' | 'appearance'>[],
) {
  const verdict = {
    clean: 'CLEAN: it rendered at every width and appearance with no failure.',
    failed: 'FAILED: fix the failures below, then check again before you reference it.',
    'static-only': 'STATIC-ONLY: no failure in the static rules, but nothing was rendered.',
  }[result.status]
  const heights = result.renders.map(
    (render) => `- ${renderLabel(render)}: ${String(render.contentHeight)} px`,
  )
  const errors = result.errors.slice(0, MAX_ERROR_LINES).map(errorLine)
  if (result.errors.length > MAX_ERROR_LINES) {
    errors.push(`- and ${String(result.errors.length - MAX_ERROR_LINES)} more`)
  }
  const lines = [
    `Visualization check ${verdict}`,
    `Source sha256: ${result.sourceSha256.slice(0, SHA_PREFIX_LENGTH)}…`,
    `Browser: ${browserText(result.browser)}`,
    ...(result.wouldEnd === undefined
      ? []
      : [
          result.wouldEnd === 'unresponsive'
            ? `The transcript frame would END as unresponsive: ${END_REASON_TEXT.unresponsive}. The frame stays mounted with a "Not responding" reload bar.`
            : `The transcript frame would END: ${END_REASON_TEXT[result.wouldEnd]}. This shows the person an unavailable placeholder.`,
        ]),
    ...section('Findings:', result.findings.map(findingLine)),
    ...section(
      'Errors the frame reported (they do not end it; the person sees the page as written):',
      errors,
    ),
    ...section('Content height:', heights),
    ...(attached.length === 0
      ? []
      : [`Screenshots attached: ${attached.map(renderLabel).join(', ')}.`]),
    ...(result.referenceLine === undefined
      ? []
      : [
          'Put exactly this line in your reply, alone on its line, to show it:',
          result.referenceLine,
        ]),
  ]
  return lines.join('\n')
}

/** The widths and appearances worth looking at when the agent did not choose: transcript and phone. */
const PREFERRED_SCREENSHOTS = [
  { width: 736, appearance: 'light' },
  { width: 736, appearance: 'dark' },
  { width: 360, appearance: 'light' },
] as const

const MAX_SCREENSHOTS = 3

/** The renders whose screenshots go to the agent: 736 light and dark and 360 light, else the first. */
export function screenshotRenders(renders: readonly VisualizationCheckRender[]) {
  const withImage = renders.filter((render) => render.screenshotBase64 !== undefined)
  const preferred = PREFERRED_SCREENSHOTS.flatMap((wanted) => {
    const found = withImage.find(
      (render) => render.width === wanted.width && render.appearance === wanted.appearance,
    )
    return found === undefined ? [] : [found]
  })
  return (preferred.length === 0 ? withImage : preferred).slice(0, MAX_SCREENSHOTS)
}
