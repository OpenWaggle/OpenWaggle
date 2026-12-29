/**
 * Visualize skill evaluation (ADR 0111, #805), after `evaluate-session-titles.ts` and t3code's
 * `evals/mcp-tool-use` `visual-preview` cases (MIT): a real model reads the installed skill,
 * answers each prompt with `write`, `edit`, `read`, `bash` and `visualize_preview` tools whose results
 * are mocked (evaluate-visualize-tools.ts), and a script grades the tool calls and the reply.
 * Run by hand against a model, never in CI.
 *
 *   bun run evaluate:visualize --model anthropic/claude-sonnet-5-5 --out /tmp/viz-eval
 *   bun run evaluate:visualize --model ... --out /tmp/viz-eval --reps 5 --cases d3-chart-clean
 *
 * `results.json` holds one record per run, `runs/<case>-<rep>.json` its tool calls and reply.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { parseArgs } from 'node:util'
import { parseModelRef } from '@shared/types/llm'
import { Schema } from '@shared/schema'
import { VISUALIZE_EVALUATION_CASES } from './evaluate-visualize-cases'
import {
  createToolState,
  EVAL_SKILL_DIRECTORY,
  EVAL_TOOLS,
  EVAL_VISUALIZATION_DIRECTORY,
  runEvalTool,
} from './evaluate-visualize-tools'
import type { VisualizeEvalCase, VisualizeEvalRun } from './evaluate-visualize-types'
import { objectFields } from './support/object-fields'

const USAGE_EXIT_CODE = 2
const JSON_INDENT = 2
const DEFAULT_REPS = 3
const DECIMAL = 10
const MAX_TURNS = 16
const MAX_OUTPUT_TOKENS = 16_000
const SKILL_DIRECTORY = path.join(
  import.meta.dirname,
  '..',
  'src',
  'main',
  'adapters',
  'pi',
  'visualize-skill',
)
const REFERENCE_NAMES = ['charts', 'maps', 'mockups', 'interaction'] as const

const { values } = parseArgs({
  options: {
    model: { type: 'string' },
    out: { type: 'string' },
    reps: { type: 'string' },
    cases: { type: 'string' },
  },
})

if (!values.model || !parseModelRef(values.model) || !values.out) {
  process.stderr.write('Use --model <provider/model> --out <directory> [--reps 3] [--cases a,b]\n')
  process.exit(USAGE_EXIT_CODE)
}
const modelReference = parseModelRef(values.model)
const outputDirectory = path.resolve(values.out)

const toolCallSchema = Schema.Struct({ name: Schema.String })

/** The skill as Pi hands it to the model: the body after the frontmatter, then the base path. */
async function skillFiles() {
  const files = new Map<string, string>()
  const skill = await readFile(path.join(SKILL_DIRECTORY, 'SKILL.md.raw'), 'utf8')
  files.set(`${EVAL_SKILL_DIRECTORY}/SKILL.md`, skill)
  for (const name of REFERENCE_NAMES) {
    files.set(
      `${EVAL_SKILL_DIRECTORY}/references/${name}.md`,
      await readFile(path.join(SKILL_DIRECTORY, 'references', `${name}.md.raw`), 'utf8'),
    )
  }
  return files
}

function systemPrompt(skill: string) {
  const body = skill.replace(/^---\n[\s\S]*?\n---\n/, '')
  return [
    'You are a coding agent inside OpenWaggle. You can use the tools write, edit, read, bash and visualize_preview.',
    '<skill name="visualize">',
    body,
    `References are relative to ${EVAL_SKILL_DIRECTORY}.`,
    '</skill>',
    'Inline visualization authoring',
    `The durable visualization directory for this session is "${EVAL_VISUALIZATION_DIRECTORY}".`,
    'When using the visualize skill, write its HTML fragment there and emit the absolute path in the documented visualize reference.',
  ].join('\n')
}

async function createRuntime() {
  // Pi ships ESM only, so this CommonJS script loads it dynamically, as the benchmarks do.
  const { ModelRuntime } = await import('@earendil-works/pi-coding-agent')
  const runtime = await ModelRuntime.create()
  const model = modelReference
    ? runtime.getModel(modelReference.provider, modelReference.modelId)
    : undefined
  if (!model) throw new Error(`Pi does not know the model ${values.model ?? ''}.`)
  return { runtime, model }
}

type Runtime = Awaited<ReturnType<typeof createRuntime>>
type Message = Parameters<Runtime['runtime']['completeSimple']>[1]['messages'][number]

async function runCase(runtime: Runtime, evalCase: VisualizeEvalCase, system: string) {
  const state = createToolState(await skillFiles())
  const messages: Message[] = [{ role: 'user', content: evalCase.prompt, timestamp: Date.now() }]
  let finalText = ''
  let tokens = 0
  for (let turn = 0; turn < MAX_TURNS; turn += 1) {
    const response = await runtime.runtime.completeSimple(
      runtime.model,
      { systemPrompt: system, messages, tools: [...EVAL_TOOLS] },
      { maxTokens: Math.min(MAX_OUTPUT_TOKENS, runtime.model.maxTokens) },
    )
    if (response.stopReason === 'error' || response.stopReason === 'aborted') {
      throw new Error(response.errorMessage ?? `Request ${response.stopReason}.`)
    }
    tokens += response.usage.input + response.usage.output
    messages.push(response)
    const calls = response.content.flatMap((part) => (part.type === 'toolCall' ? [part] : []))
    finalText = response.content.map((part) => (part.type === 'text' ? part.text : '')).join('')
    if (calls.length === 0) break
    for (const call of calls) {
      const named = objectFields(toolCallSchema, call)
      const text = runEvalTool(state, evalCase, named?.name ?? '', call.arguments)
      messages.push({
        role: 'toolResult',
        toolCallId: call.id,
        toolName: call.name,
        content: [{ type: 'text', text }],
        isError: false,
        timestamp: Date.now(),
      })
    }
  }
  const run: VisualizeEvalRun = {
    writes: state.writes,
    reads: state.reads,
    shellCommands: state.shellCommands,
    previews: state.previews,
    toolSearches: state.toolSearches,
    finalText,
  }
  return { run, tokens }
}

async function main() {
  const runtime = await createRuntime()
  const reps = Number.parseInt(values.reps ?? String(DEFAULT_REPS), DECIMAL)
  const wanted = values.cases ? new Set(values.cases.split(',')) : null
  const cases = VISUALIZE_EVALUATION_CASES.filter((entry) => !wanted || wanted.has(entry.id))
  const skill = await readFile(path.join(SKILL_DIRECTORY, 'SKILL.md.raw'), 'utf8')
  const system = systemPrompt(skill)
  await mkdir(path.join(outputDirectory, 'runs'), { recursive: true })
  const results: unknown[] = []
  for (const evalCase of cases) {
    for (let rep = 0; rep < reps; rep += 1) {
      const { run, tokens } = await runCase(runtime, evalCase, system)
      const grade = evalCase.grade(run)
      results.push({ id: evalCase.id, rep, pass: grade.pass, reason: grade.reason, tokens })
      await writeFile(
        path.join(outputDirectory, 'runs', `${evalCase.id}-${String(rep)}.json`),
        `${JSON.stringify({ evalCase: evalCase.id, grade, run }, null, JSON_INDENT)}\n`,
      )
      process.stdout.write(
        `${evalCase.id} #${String(rep)}: ${grade.pass ? 'pass' : 'FAIL'} (${grade.reason}) ${String(tokens)} tok\n`,
      )
    }
  }
  await writeFile(
    path.join(outputDirectory, 'results.json'),
    `${JSON.stringify(results, null, JSON_INDENT)}\n`,
  )
  process.stdout.write(`Wrote ${outputDirectory}\n`)
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
  process.exitCode = 1
})
