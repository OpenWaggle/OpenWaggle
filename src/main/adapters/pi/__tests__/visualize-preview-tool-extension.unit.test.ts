import type { ExtensionAPI, ToolDefinition } from '@earendil-works/pi-coding-agent'
import { SessionId } from '@shared/types/brand'
import type { VisualizationCheckResult } from '@shared/types/inline-visualization-check'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import type {
  InlineVisualizationCheckShape,
  VisualizationCheckInput,
} from '../../../ports/inline-visualization-check'
import { createVisualizePreviewToolExtension } from '../visualize-preview-tool-extension'

const SESSION = SessionId('tool-session')
const REFERENCE = 'visualize{"path":"/work/chart.html"}'

async function pngBase64() {
  const buffer = await sharp({
    create: { width: 8, height: 8, channels: 3, background: '#ffffff' },
  })
    .png()
    .toBuffer()
  return buffer.toString('base64')
}

async function cleanResult() {
  const screenshotBase64 = await pngBase64()
  const result: VisualizationCheckResult = {
    status: 'clean',
    sourceSha256: 'f'.repeat(64),
    findings: [],
    errors: [],
    renders: [
      { width: 360, appearance: 'light', contentHeight: 300, screenshotBase64 },
      { width: 736, appearance: 'light', contentHeight: 280, screenshotBase64 },
      { width: 736, appearance: 'dark', contentHeight: 280, screenshotBase64 },
      { width: 1024, appearance: 'dark', contentHeight: 260, screenshotBase64 },
    ],
    browser: { state: 'ready' },
    referenceLine: REFERENCE,
  }
  return result
}

function register(result: VisualizationCheckResult) {
  const inputs: VisualizationCheckInput[] = []
  const check = fromPartial<InlineVisualizationCheckShape>({
    check: (input: VisualizationCheckInput) =>
      Effect.sync(() => {
        inputs.push(input)
        return result
      }),
  })
  const tools: ToolDefinition[] = []
  const pi = fromPartial<ExtensionAPI>({
    registerTool: (tool: ToolDefinition) => tools.push(tool),
    on: () => undefined,
  })
  createVisualizePreviewToolExtension({ sessionId: SESSION, check })(pi)
  const tool = tools[0]
  if (tool === undefined) throw new Error('the tool was not registered')
  const run = (params: unknown, signal?: AbortSignal) =>
    tool.execute('call-1', fromPartial(params), signal, undefined, fromPartial({}))
  return { tool, run, inputs }
}

describe('the visualize_preview tool', () => {
  it('is registered deferred, found through tool_search, with a description that stands alone', async () => {
    const { tool } = register(await cleanResult())

    expect(tool.name).toBe('visualize_preview')
    expect(tool.exposure).toBe('deferred')
    expect(tool.promptSnippet).toBeUndefined()
    expect(tool.description).toContain('visualize{"path":...}')
    expect(tool.description).toContain('360, 736 and 1024')
    expect(tool.description).toContain('viewport-height')
  })

  it('checks the file for the Session and returns a text summary with three screenshots', async () => {
    const { run, inputs } = register(await cleanResult())

    const output = await run({ path: '/work/chart.html', title: 'Chart', mode: 'wide' })

    expect(inputs).toEqual([
      { sessionId: SESSION, sourcePath: '/work/chart.html', title: 'Chart', mode: 'wide' },
    ])
    const [text, ...images] = output.content
    expect(text).toMatchObject({ type: 'text' })
    expect(text?.type === 'text' ? text.text : '').toContain(REFERENCE)
    expect(images).toHaveLength(3)
    for (const image of images) {
      expect(image).toMatchObject({ type: 'image', mimeType: 'image/png' })
    }
    expect(output.details).toMatchObject({ status: 'clean', browser: 'ready' })
    expect(output.isError).toBeUndefined()
  })

  it.each([
    ['light', ['light']],
    ['dark', ['dark']],
    ['both', undefined],
  ] as const)('passes appearance %s on', async (appearance, appearances) => {
    const { run, inputs } = register(await cleanResult())

    await run({ path: '/work/chart.html', appearance, widths: [500] })

    expect(inputs[0]?.widths).toEqual([500])
    expect(inputs[0]?.appearances).toEqual(appearances)
  })

  it('returns only text when the check rendered nothing', async () => {
    const { run } = register({
      status: 'static-only',
      sourceSha256: 'f'.repeat(64),
      findings: [],
      errors: [],
      renders: [],
      browser: { state: 'installing', progress: 'starting' },
      referenceLine: REFERENCE,
    })

    const output = await run({ path: '/work/chart.html' })

    expect(output.content).toHaveLength(1)
    expect(output.content[0]).toMatchObject({ type: 'text' })
  })

  it.each([
    [{ path: 'relative/chart.html' }, 'absolute path'],
    [{}, 'Invalid visualize_preview arguments'],
    [{ path: '/work/chart.html', widths: [5] }, 'Invalid visualize_preview arguments'],
    [{ path: '/work/chart.html', appearance: 'sepia' }, 'Invalid visualize_preview arguments'],
  ])('refuses %j as an error result without checking', async (params, message) => {
    const { run, inputs } = register(await cleanResult())

    const output = await run(params)

    expect(output.isError).toBe(true)
    expect(output.content[0]).toMatchObject({ type: 'text' })
    expect(JSON.stringify(output.content[0])).toContain(message)
    expect(inputs).toEqual([])
  })

  it('threads the AbortSignal into check and returns an error when aborted mid-check', async () => {
    const controller = new AbortController()
    const receivedSignals: (AbortSignal | undefined)[] = []
    const check = fromPartial<InlineVisualizationCheckShape>({
      check: (input: VisualizationCheckInput) =>
        Effect.sync(() => {
          receivedSignals.push(input.signal)
          controller.abort(new Error('cancelled by user'))
          return {
            status: 'static-only',
            sourceSha256: 'f'.repeat(64),
            findings: [],
            errors: [],
            renders: [],
            browser: { state: 'unavailable', reason: 'The visualization check was aborted.' },
          } satisfies VisualizationCheckResult
        }),
    })
    const tools: ToolDefinition[] = []
    const pi = fromPartial<ExtensionAPI>({
      registerTool: (tool: ToolDefinition) => tools.push(tool),
      on: () => undefined,
    })
    createVisualizePreviewToolExtension({ sessionId: SESSION, check })(pi)
    const tool = tools[0]
    if (tool === undefined) throw new Error('the tool was not registered')

    const output = await tool.execute(
      'call-abort',
      fromPartial({ path: '/work/chart.html' }),
      controller.signal,
      undefined,
      fromPartial({}),
    )

    expect(receivedSignals).toEqual([controller.signal])
    expect(output.isError).toBe(true)
    expect(JSON.stringify(output.content[0])).toContain('cancelled by user')
  })
})
