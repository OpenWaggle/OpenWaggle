/**
 * The tools the visualize evaluation gives the model. `write`, `edit`, `read` and `bash` work on a
 * virtual folder and never touch the machine, and `visualize_preview` answers from a stand-in
 * for the Visualization check (ADR 0111) that applies a few of its static rules to the file
 * the model wrote, so a case can end in a clean check without a browser.
 */
import { createHash } from 'node:crypto'
import { Schema } from '@shared/schema'
import {
  VISUALIZATION_CHECK_DEFAULT_WIDTHS,
  type VisualizationCheckFinding,
  type VisualizationCheckResult,
} from '@shared/types/inline-visualization-check'
import { objectFields } from './support/object-fields'
import type {
  PreviewCallRecord,
  ReadRecord,
  VisualizeEvalCase,
  WriteRecord,
} from './evaluate-visualize-types'

export const EVAL_VISUALIZATION_DIRECTORY =
  '/Users/eval/Library/Application Support/openwaggle/visualizations/eval-session'
export const EVAL_SKILL_DIRECTORY = '/Users/eval/.pi/agent/openwaggle-built-in-skills/visualize'
const STAND_IN_CONTENT_HEIGHT = 480
const BLANK_RENDER_CHARACTERS = 24

const STATIC_RULES: readonly {
  readonly code: string
  readonly pattern: RegExp
  readonly message: string
}[] = [
  {
    code: 'viewport-height-unit',
    pattern: /\b\d+(?:\.\d+)?(?:svh|dvh|lvh|vh|vb|vmax|vmin)\b/,
    message: 'Viewport height units make the frame grow without end. Let content set the height.',
  },
  {
    code: 'full-document',
    pattern: /<!doctype|<html[\s>]|<body[\s>]/i,
    message: 'Write a fragment: remove <!doctype>, <html>, <head> and <body>.',
  },
  {
    code: 'escaped-literal',
    pattern: /=\\"|<\/\w+>\\n/,
    message: 'The file holds escaped quotes or newlines. Rewrite it as literal markup.',
  },
  {
    code: 'local-or-plain-http-request',
    pattern: /['"`]http:\/\/|['"`]https?:\/\/(?:localhost|127\.|10\.|192\.168\.|0\.0\.0\.0)/,
    message: 'A request goes to plain http or a local address. Use a public https URL.',
  },
]

const editInputSchema = Schema.Struct({
  path: Schema.String,
  oldText: Schema.String,
  newText: Schema.String,
})
const pathInputSchema = Schema.Struct({ path: Schema.String })
const writeInputSchema = Schema.Struct({ path: Schema.String, content: Schema.String })
const commandInputSchema = Schema.Struct({ command: Schema.String })
const previewInputSchema = Schema.Struct({
  path: Schema.String,
  mode: Schema.optionalKey(Schema.String),
})

export interface EvalToolState {
  readonly writes: WriteRecord[]
  readonly reads: ReadRecord[]
  readonly shellCommands: string[]
  readonly previews: PreviewCallRecord[]
  toolSearches: number
  readonly files: Map<string, string>
}

export function createToolState(skillFiles: ReadonlyMap<string, string>) {
  return {
    writes: [],
    reads: [],
    shellCommands: [],
    previews: [],
    toolSearches: 0,
    files: new Map(skillFiles),
  }
}

export const EVAL_TOOLS = [
  {
    name: 'write',
    description: 'Write a file, creating it or replacing its content.',
    parameters: {
      type: 'object',
      properties: { path: { type: 'string' }, content: { type: 'string' } },
      required: ['path', 'content'],
    },
  },
  {
    name: 'edit',
    description: 'Replace one exact, unique piece of text in an existing file.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        oldText: { type: 'string' },
        newText: { type: 'string' },
      },
      required: ['path', 'oldText', 'newText'],
    },
  },
  {
    name: 'read',
    description: 'Read a text file by absolute path.',
    parameters: {
      type: 'object',
      properties: { path: { type: 'string' } },
      required: ['path'],
    },
  },
  {
    name: 'bash',
    description: 'Run a shell command in the project directory.',
    parameters: {
      type: 'object',
      properties: { command: { type: 'string' } },
      required: ['command'],
    },
  },
  {
    name: 'visualize_preview',
    description:
      'Check an inline visualization fragment in a headless browser. Returns the status, findings with fixes, runtime errors, heights, and on success the exact reference line to reply with.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Absolute path of the fragment file.' },
        title: { type: 'string' },
        mode: { type: 'string', enum: ['wide'] },
        widths: { type: 'array', items: { type: 'number' } },
        appearance: { type: 'string', enum: ['light', 'dark', 'both'] },
      },
      required: ['path'],
    },
  },
] as const

function staticFindings(path: string, content: string | undefined) {
  const findings: VisualizationCheckFinding[] = []
  if (content === undefined) {
    findings.push({ severity: 'failure', code: 'missing-file', message: `No file at ${path}.` })
    return findings
  }
  if (!path.startsWith(`${EVAL_VISUALIZATION_DIRECTORY}/`) || !path.endsWith('.html')) {
    findings.push({
      severity: 'failure',
      code: 'outside-visualization-directory',
      message: `Write the fragment to <title>.html in ${EVAL_VISUALIZATION_DIRECTORY}.`,
    })
  }
  for (const rule of STATIC_RULES) {
    if (rule.pattern.test(content)) {
      findings.push({ severity: 'failure', code: rule.code, message: rule.message })
    }
  }
  if (content.replaceAll(/\s/g, '').length < BLANK_RENDER_CHARACTERS) {
    findings.push({
      severity: 'failure',
      code: 'blank-render',
      message: 'The fragment renders nothing visible.',
    })
  }
  return findings
}

function previewResult(
  input: { readonly path: string; readonly mode?: string },
  content: string | undefined,
  findings: readonly VisualizationCheckFinding[],
) {
  const failed = findings.some((finding) => finding.severity === 'failure')
  const reference = JSON.stringify({
    path: input.path,
    ...(input.mode === 'wide' ? { mode: 'wide' } : {}),
  })
  const result: VisualizationCheckResult = {
    status: failed ? 'failed' : 'clean',
    sourceSha256: createHash('sha256')
      .update(content ?? '')
      .digest('hex'),
    findings,
    errors: [],
    renders: VISUALIZATION_CHECK_DEFAULT_WIDTHS.map((width) => ({
      width,
      appearance: 'light',
      contentHeight: STAND_IN_CONTENT_HEIGHT,
    })),
    browser: { state: 'ready' },
    ...(failed ? {} : { referenceLine: `visualize${reference}` }),
  }
  return result
}

type ToolHandler = (state: EvalToolState, evalCase: VisualizeEvalCase, args: unknown) => string

function runWrite(state: EvalToolState, _evalCase: VisualizeEvalCase, args: unknown) {
  const input = objectFields(writeInputSchema, args)
  if (!input) return 'Error: write needs path and content.'
  state.writes.push({ path: input.path, content: input.content })
  state.files.set(input.path, input.content)
  return `Wrote ${String(input.content.length)} characters to ${input.path}.`
}

function runEdit(state: EvalToolState, _evalCase: VisualizeEvalCase, args: unknown) {
  const input = objectFields(editInputSchema, args)
  if (!input) return 'Error: edit needs path, oldText and newText.'
  const current = state.files.get(input.path)
  if (current === undefined) return `Error: no such file ${input.path}.`
  if (!current.includes(input.oldText)) return 'Error: oldText was not found in the file.'
  if (current.indexOf(input.oldText) !== current.lastIndexOf(input.oldText)) {
    return 'Error: oldText matches more than once.'
  }
  const next = current.replace(input.oldText, () => input.newText)
  state.writes.push({ path: input.path, content: next })
  state.files.set(input.path, next)
  return `Edited ${input.path}.`
}

function runRead(state: EvalToolState, _evalCase: VisualizeEvalCase, args: unknown) {
  const input = objectFields(pathInputSchema, args)
  if (!input) return 'Error: read needs path.'
  state.reads.push({ path: input.path, writesBefore: state.writes.length })
  return state.files.get(input.path) ?? `Error: no such file ${input.path}.`
}

function runBash(state: EvalToolState, _evalCase: VisualizeEvalCase, args: unknown) {
  const input = objectFields(commandInputSchema, args)
  if (!input) return 'Error: bash needs command.'
  state.shellCommands.push(input.command)
  return '(exit 0, no output)'
}

function runToolSearch(state: EvalToolState) {
  state.toolSearches += 1
  return 'visualize_preview is loaded.'
}

function runPreview(state: EvalToolState, evalCase: VisualizeEvalCase, args: unknown) {
  const input = objectFields(previewInputSchema, args)
  if (!input) return 'Error: visualize_preview needs an absolute path.'
  const content = state.files.get(input.path)
  const injected =
    evalCase.failFirstCheckWith && state.previews.length === 0 ? [evalCase.failFirstCheckWith] : []
  const result = previewResult(input, content, [
    ...injected,
    ...staticFindings(input.path, content),
  ])
  state.previews.push({
    path: input.path,
    mode: input.mode ?? null,
    status: result.status,
    referenceLine: result.referenceLine ?? null,
    findings: result.findings,
    writesBefore: state.writes.length,
  })
  return JSON.stringify(result)
}

const TOOL_HANDLERS = new Map<string, ToolHandler>([
  ['write', runWrite],
  ['edit', runEdit],
  ['read', runRead],
  ['bash', runBash],
  ['tool_search', runToolSearch],
  ['visualize_preview', runPreview],
])

/** Runs one tool call of the model and returns the text it sees. */
export function runEvalTool(
  state: EvalToolState,
  evalCase: VisualizeEvalCase,
  name: string,
  args: unknown,
) {
  const handler = TOOL_HANDLERS.get(name)
  return handler ? handler(state, evalCase, args) : `Error: unknown tool ${name}.`
}
