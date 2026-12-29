import type { SessionId } from '@shared/types/brand'
import { VISUALIZE_PREVIEW_TOOL_NAME } from '@shared/constants/visualize-preview'
import type { VisualizationCheckAppearance } from '@shared/types/inline-visualization-check'
import * as Effect from 'effect/Effect'
import { type Static, Type } from 'typebox'
import { Check, Errors } from 'typebox/value'
import { createLogger } from '../../logger'
import { platformPath } from '../../platform/platform-services'
import type { InlineVisualizationCheckShape } from '../../ports/inline-visualization-check'
import { onDemandToolRegistration } from './openwaggle-on-demand-tools'
import { boundedScreenshotPng } from './visualize-preview-images'
import { screenshotRenders, visualizePreviewSummary } from './visualize-preview-summary'
import type { SynchronousExtensionFactory } from './synchronous-extension-factory'

const logger = createLogger('visualize-preview-tool')

const MAX_PATH_LENGTH = 4_096
const MAX_TITLE_LENGTH = 200
const MIN_WIDTH = 240
const MAX_WIDTH = 2_000
const MAX_WIDTHS = 6

const parameters = Type.Object({
  path: Type.String({
    minLength: 1,
    maxLength: MAX_PATH_LENGTH,
    description:
      'Absolute path of the fragment you wrote, a lowercase-hyphenated name ending in .html such as "sales-by-region.html", inside your visualization folder or the project.',
  }),
  title: Type.Optional(
    Type.String({
      maxLength: MAX_TITLE_LENGTH,
      description: 'The title the reference line will carry, if you want one.',
    }),
  ),
  mode: Type.Optional(
    Type.Literal('wide', {
      description: 'Put "wide" when the reference will use the wide mode; omit it otherwise.',
    }),
  ),
  widths: Type.Optional(
    Type.Array(Type.Integer({ minimum: MIN_WIDTH, maximum: MAX_WIDTH }), {
      maxItems: MAX_WIDTHS,
      description: 'Pixel widths to render at. Default: 360, 736 and 1024.',
    }),
  ),
  appearance: Type.Optional(
    Type.Enum(['light', 'dark', 'both'], {
      description: 'Which appearance to render. Default: both.',
    }),
  ),
})
type VisualizePreviewParameters = Static<typeof parameters>

const DESCRIPTION =
  'Check an inline visualization (an HTML fragment you wrote to a file) before you show it. It renders the fragment the way the chat will, in OpenWaggle\'s own sandboxed frame, with the same content security policy, network rules and theme, at 360, 736 and 1024 px in light and dark, and reports what the person would see: uncaught errors and unhandled rejections, scripts or stylesheets that failed to load or were refused (requests to this computer or its local network are refused), a blank result, anything that would end the frame, and the content height at each width, plus static problems (viewport-height units, a full document instead of a fragment, a file name that is not lowercase-hyphenated .html, a file over 5 MB, plain http: or local resource URLs, a root element without an id). It returns screenshots of 736 px in light and dark and 360 px in light with a text summary. When nothing failed it returns the exact `visualize{"path":...}` reference line: put that line, unchanged and alone on its line, in your reply to show the visualization. If it failed, fix each failure and check again before you reference the file. Console warnings are not failures. With no browser installed yet it starts the download and returns the static checks only, saying so; do not wait for it, reference the file when the static checks are clean. A reference you did not check is checked by OpenWaggle after your reply, and a failure there costs the person an extra round.'

function validationDetails(value: unknown) {
  return [...Errors(parameters, value)]
    .map((error) => `${error.instancePath || 'arguments'}: ${error.message}`)
    .join('; ')
}

function appearancesOf(appearance: VisualizePreviewParameters['appearance']) {
  if (appearance === 'light' || appearance === 'dark') {
    return [appearance] as const satisfies readonly VisualizationCheckAppearance[]
  }
  return undefined
}

interface VisualizePreviewToolInput {
  readonly sessionId: SessionId
  readonly check: InlineVisualizationCheckShape
}

async function runCheck(
  input: VisualizePreviewToolInput,
  params: unknown,
  signal: AbortSignal | undefined,
) {
  if (!Check(parameters, params)) {
    throw new Error(
      `Invalid ${VISUALIZE_PREVIEW_TOOL_NAME} arguments: ${validationDetails(params)}`,
    )
  }
  if (!platformPath().isAbsolute(params.path)) {
    throw new Error(
      `${VISUALIZE_PREVIEW_TOOL_NAME} needs an absolute path; ${JSON.stringify(params.path)} is not one.`,
    )
  }
  const appearances = appearancesOf(params.appearance)
  const result = await Effect.runPromise(
    input.check.check({
      sessionId: input.sessionId,
      sourcePath: params.path,
      ...(params.title === undefined ? {} : { title: params.title }),
      ...(params.mode === undefined ? {} : { mode: params.mode }),
      ...(params.widths === undefined ? {} : { widths: params.widths }),
      ...(appearances === undefined ? {} : { appearances }),
      ...(signal === undefined ? {} : { signal }),
    }),
  )
  signal?.throwIfAborted()
  const images = await Promise.all(
    screenshotRenders(result.renders).map(async (render) => ({
      render,
      data:
        render.screenshotBase64 === undefined
          ? null
          : await boundedScreenshotPng(render.screenshotBase64),
    })),
  )
  const shown = images.flatMap((image) =>
    image.data === null ? [] : [{ ...image, data: image.data }],
  )
  const text = visualizePreviewSummary(
    result,
    shown.map((image) => image.render),
  )
  return {
    content: [
      { type: 'text' as const, text },
      ...shown.map((image) => ({
        type: 'image' as const,
        data: image.data,
        mimeType: 'image/png',
      })),
    ],
    details: {
      status: result.status,
      sourceSha256: result.sourceSha256,
      findings: result.findings.map((finding) => finding.code),
      browser: result.browser.state,
    },
  }
}

/**
 * The `visualize_preview` tool (ADR 0111): the agent's own Visualization check, on the Host's
 * headless browser. It is registered `deferred` like the other on-demand OpenWaggle tools, so the
 * model finds it through `tool_search` and pays for its schema only when it uses it.
 */
export function createVisualizePreviewToolExtension(input: VisualizePreviewToolInput) {
  return ((pi) => {
    onDemandToolRegistration(pi).registerTool({
      name: VISUALIZE_PREVIEW_TOOL_NAME,
      label: 'Visualization check',
      description: DESCRIPTION,
      parameters,
      executionMode: 'parallel',
      async execute(_toolCallId, params, signal) {
        try {
          signal?.throwIfAborted()
          return await runCheck(input, params, signal)
        } catch (error) {
          logger.warn('A visualization check failed to run', {
            error: error instanceof Error ? error.message : String(error),
          })
          return {
            content: [
              { type: 'text', text: error instanceof Error ? error.message : String(error) },
            ],
            details: null,
            isError: true,
          }
        }
      },
    })
  }) satisfies SynchronousExtensionFactory
}
