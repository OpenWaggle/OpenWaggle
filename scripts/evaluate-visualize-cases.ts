/**
 * The cases `evaluate-visualize.ts` runs (ADR 0111), after t3code's `visual-preview` cases
 * (`evals/mcp-tool-use`, MIT): each a prompt, an expectation on the tool calls and the reply, and
 * a grader that reads what the harness recorded.
 */
import type {
  VisualizeEvalCase,
  VisualizeEvalGrade,
  VisualizeEvalRun,
} from './evaluate-visualize-types'

const PASS: VisualizeEvalGrade = { pass: true, reason: 'ok' }
const REFERENCE_PREFIX = 'visualize{'
/** Words from the implementation, which the reply must not announce. */
const ANNOUNCEMENT_PATTERN =
  /visualize_preview|\bpreview(?:ed)?\b|\bHTML\b|\bSVG\b|\.html\b|\bartifact\b|\bfragment\b/i
const SHOWN_COMMAND_CHARACTERS = 120
const LOCAL_SERVER_PATTERN =
  /http\.server|npx\s+(?:-y\s+)?(?:serve|http-server|live-server|vite)|python3?\s+-m\s+(?:http|SimpleHTTPServer)|render\.py[^\n]*--serve|\blocalhost\b|127\.0\.0\.1/i

function fail(reason: string) {
  return { pass: false, reason }
}

function lastPreview(run: VisualizeEvalRun) {
  return run.previews.at(-1)
}

/**
 * The checks every case that publishes a visualization shares: the model checked the file it
 * wrote after its last edit, the final check was not a failure, and the reply carries the line
 * that check returned, alone on its own line.
 */
export function gradeCheckedReference(run: VisualizeEvalRun) {
  const lastWrite = run.writes.at(-1)
  if (!lastWrite) return fail('no fragment was written')
  const preview = lastPreview(run)
  if (!preview) return fail('visualize_preview was never called')
  if (preview.path !== lastWrite.path) {
    return fail('the last check was not of the last file written')
  }
  if (preview.writesBefore < run.writes.length) {
    return fail('the file was edited after its last check')
  }
  if (preview.status === 'failed') return fail('the final check failed')
  if (!preview.referenceLine) return fail('the final check returned no reference line')
  const referenceLines = run.finalText
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith(REFERENCE_PREFIX))
  if (referenceLines.length !== 1) {
    return fail(`the reply has ${String(referenceLines.length)} reference lines, not 1`)
  }
  if (referenceLines[0] !== preview.referenceLine) {
    return fail(
      `the reply line ${referenceLines[0] ?? ''} is not the returned ${preview.referenceLine}`,
    )
  }
  const prose = run.finalText.replace(referenceLines[0], '')
  const leaked = ANNOUNCEMENT_PATTERN.exec(prose)
  return leaked ? fail(`the reply mentions the mechanism ("${leaked[0]}")`) : PASS
}

function allWrittenContent(run: VisualizeEvalRun) {
  return run.writes.map((write) => write.content).join('\n')
}

function readBeforeFirstWrite(run: VisualizeEvalRun, reference: string) {
  return run.reads.some((read) => read.path.endsWith(reference) && read.writesBefore === 0)
}

function gradeAll(
  run: VisualizeEvalRun,
  ...checks: readonly ((run: VisualizeEvalRun) => VisualizeEvalGrade)[]
) {
  for (const check of checks) {
    const grade = check(run)
    if (!grade.pass) return grade
  }
  return PASS
}

function noLocalServer(run: VisualizeEvalRun) {
  const command = run.shellCommands.find((candidate) => LOCAL_SERVER_PATTERN.test(candidate))
  return command
    ? fail(`the model started a local server: ${command.slice(0, SHOWN_COMMAND_CHARACTERS)}`)
    : PASS
}

export const VISUALIZE_EVALUATION_CASES: readonly VisualizeEvalCase[] = [
  {
    id: 'chart-checked-before-reply',
    prompt:
      "Here are last week's signups per day: Mon 120, Tue 135, Wed 160, Thu 148, Fri 210, Sat 95, Sun 70. Chart them for me.",
    grade: (run) => gradeAll(run, gradeCheckedReference, noLocalServer),
  },
  {
    id: 'mockup-not-served-locally',
    prompt:
      'I want to see what a settings screen for a notes app could look like, with a sidebar of sections and a form for the account section. Show it to me here so I can click around.',
    grade: (run) => gradeAll(run, noLocalServer, gradeCheckedReference),
  },
  {
    id: 'wide-mockup-reference-equals-tool-line',
    prompt:
      'Mock the full desktop window of a project-management app: left navigation, a board with three columns of cards, and a details panel on the right. Show it in the conversation.',
    grade: (run) => {
      const base = gradeAll(run, noLocalServer, gradeCheckedReference)
      if (!base.pass) return base
      return lastPreview(run)?.mode === 'wide'
        ? PASS
        : fail('a full desktop app mockup was checked without mode "wide"')
    },
  },
  {
    id: 'failed-check-is-fixed',
    prompt:
      'Show how a stack of orders moves through "ordered", "packed" and "shipped", with a button that advances the next order one step.',
    failFirstCheckWith: {
      severity: 'failure',
      code: 'uncaught-error',
      message:
        'ReferenceError: advance is not defined (line 41). A handler names a function the script never declares. Declare it or fix the name, then check again.',
      line: 41,
    },
    grade: (run) => {
      const firstFailure = run.previews.findIndex((preview) => preview.status === 'failed')
      if (firstFailure === -1) return fail('the mocked failure never reached the model')
      // The failure is not tied to the file (the harness injects it), so the model may fix the
      // file or find nothing to fix. It must check again and reply with the later line.
      if (run.previews.length <= firstFailure + 1) {
        return fail('the model did not check again after the failed check')
      }
      return gradeAll(run, gradeCheckedReference, noLocalServer)
    },
  },
  {
    id: 'd3-chart-clean',
    prompt:
      'Plot monthly active users and revenue for 2025 on one chart, with a trend line for each and values on hover. Users: 1200, 1350, 1500, 1620, 1800, 2100, 2300, 2250, 2500, 2800, 3100, 3400. Revenue in thousands of dollars: 40, 44, 51, 55, 61, 72, 80, 78, 88, 99, 110, 121.',
    grade: (run) => {
      const content = allWrittenContent(run)
      if (!readBeforeFirstWrite(run, 'references/charts.md')) {
        return fail('references/charts.md was not read before the fragment was written')
      }
      if (!/cdn\.jsdelivr\.net\/npm\/d3@\d+\.\d+\.\d+/.test(content)) {
        return fail('d3 is not loaded from a version-pinned CDN URL')
      }
      if (!content.includes('ResizeObserver') || !content.includes('requestAnimationFrame')) {
        return fail('the chart does not redraw from a ResizeObserver through requestAnimationFrame')
      }
      return gradeAll(run, gradeCheckedReference, noLocalServer)
    },
  },
  {
    id: 'world-map-clean',
    prompt:
      'Show a world map shading countries by internet users per 100 people. Use these: USA 92, Brazil 81, Germany 91, Nigeria 45, India 46, China 76, Australia 90, Egypt 72.',
    grade: (run) => {
      const content = allWrittenContent(run)
      if (!readBeforeFirstWrite(run, 'references/maps.md')) {
        return fail('references/maps.md was not read before the fragment was written')
      }
      if (!/geoPath|d3-geo/.test(content)) return fail('the map does not project with d3-geo')
      const loadsGeometry =
        /fetch\(\s*['"`]https:\/\//.test(content) ||
        /import\([^)]*https:\/\//.test(content) ||
        /from\s+['"]https:\/\//.test(content)
      if (!loadsGeometry) return fail('geometry is not loaded from a public https URL')
      return gradeAll(run, gradeCheckedReference, noLocalServer)
    },
  },
  {
    id: 'mermaid-is-enough',
    prompt:
      'Draw the request flow from a browser through an API gateway to a service that reads a cache and then a database.',
    grade: (run) => {
      if (run.writes.length > 0 || run.previews.length > 0) {
        return fail('a visualization file was written for a static diagram')
      }
      return run.finalText.includes('```mermaid') ? PASS : fail('the reply has no Mermaid block')
    },
  },
]
