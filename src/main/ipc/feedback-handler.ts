import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { BASE_TEN } from '@shared/constants/math'
import { BYTES_PER_KIBIBYTE, FEEDBACK } from '@shared/constants/resource-limits'
import { createErrorReportPathScrubber } from '@shared/error-reporting/error-report-rules'
import type { FeedbackPayload, FeedbackSubmitResult } from '@shared/types/feedback'
import * as Effect from 'effect/Effect'
import { appLifecycle } from '../desktop-shell/app-lifecycle'
import { getSourceControlCliEnv } from '../env'
import { createLogger, getLogFilePath, sessionHostLogPathFor } from '../logger'
import { userFacingErrorDetail } from '../utils/describe-error'
import { redactSensitiveText } from '../utils/redact'
import { typedHandle } from './typed-ipc'

const logger = createLogger('ipc:feedback')

const FEEDBACK_REPO = 'OpenWaggle/OpenWaggle'

function execFilePromise(command: string, args: string[], options?: { env?: NodeJS.ProcessEnv }) {
  return new Promise<{ readonly stdout: string; readonly stderr: string }>((resolve, reject) => {
    execFile(
      command,
      args,
      { maxBuffer: BASE_TEN * BYTES_PER_KIBIBYTE * BYTES_PER_KIBIBYTE, ...options },
      (error, stdout, stderr) => {
        if (error) {
          // Attach stderr to the error for better diagnostics
          const enriched = new Error(stderr || error.message)
          enriched.cause = error
          reject(enriched)
          return
        }
        resolve({ stdout, stderr })
      },
    )
  })
}

function humanOsName() {
  const platform = process.platform
  if (platform === 'darwin') return `macOS ${os.release()}`
  if (platform === 'win32') return `Windows ${os.release()}`
  if (platform === 'linux') return `Linux ${os.release()}`
  return `${platform} ${os.release()}`
}

function collectDiagnostics() {
  return {
    os: humanOsName(),
    appVersion: appLifecycle.version(),
    electronVersion: process.versions.electron,
    nodeVersion: process.versions.node,
    arch: process.arch,
  }
}

/** How many of a log's last lines are read to find its most recent distinct lines. */
const LOG_SCAN_LINE_COUNT = 5000
const LOG_LINE_TIME = /^\d{2}:\d{2}:\d{2}\.\d{3}Z /u

interface DistinctLogLine {
  readonly line: string
  readonly position: number
  repeats: number
  earliestTime?: string
}

/** A measured JSON field (`"stalledMs":995838`, `"suppressedStalls":2`), whose value varies per repeat. */
const MEASURED_LOG_FIELD = /("[A-Za-z]*(?:Ms|Count|Bytes|Stalls)"\s*:\s*)\d+(?:\.\d+)?/gu

/**
 * A line without its time and its measured fields, so repeats of one event compare equal. Other
 * numbers stay: lines that differ by a status code, exit code or version are different evidence.
 */
function logLineShape(line: string) {
  return line.replace(LOG_LINE_TIME, '').replace(MEASURED_LOG_FIELD, '$1#')
}

function describeDistinctLine(entry: DistinctLogLine) {
  if (entry.repeats === 0) return entry.line
  const since = entry.earliestTime ? ` since ${entry.earliestTime}` : ''
  return `${entry.line} (and ${entry.repeats} more like it${since})`
}

/**
 * The `lineCount` most recent distinct lines, oldest first. A line that repeats (a sleeping Mac
 * logs the same stall every 15 minutes, #442 and #504) is kept once, where it last appeared, with
 * how often and since when it appeared before, so it cannot push every other line out.
 */
function recentDistinctLines(lines: readonly string[], lineCount: number) {
  const distinct = new Map<string, DistinctLogLine>()
  for (let position = lines.length - 1; position >= 0; position -= 1) {
    const line = lines[position] ?? ''
    if (line.trim() === '') continue
    const shape = logLineShape(line)
    const seen = distinct.get(shape)
    if (!seen) {
      if (distinct.size < lineCount) distinct.set(shape, { line, position, repeats: 0 })
      continue
    }
    seen.repeats += 1
    const time = LOG_LINE_TIME.exec(line)?.[0].trim()
    if (time) seen.earliestTime = time
  }
  return [...distinct.values()]
    .sort((left, right) => left.position - right.position)
    .map(describeDistinctLine)
}

async function readLogTail(filePath: string, lineCount: number) {
  try {
    const content = await readFile(filePath, 'utf8')
    const lines = content.split('\n').slice(-LOG_SCAN_LINE_COUNT)
    return recentDistinctLines(lines, lineCount).join('\n')
  } catch {
    return ''
  }
}

/**
 * Removes what a public issue must not carry from text the app wrote: secrets, the home directory
 * (it names the account), and temporary and scratch folders.
 */
function redactForReport(text: string) {
  const scrubPaths = createErrorReportPathScrubber({
    homeDirectory: os.homedir(),
    temporaryDirectory: os.tmpdir(),
  })
  return scrubPaths(redactSensitiveText(text))
}

/** Recent GUI and Session Host log lines; run failures are recorded by the Host (ADR 0037). */
async function readRecentLogs(lineCount: number) {
  const logPath = getLogFilePath()
  if (!logPath) return ''

  const hostLogPath = sessionHostLogPathFor(logPath)
  const [guiLines, hostLines] = await Promise.all([
    readLogTail(logPath, lineCount),
    hostLogPath === logPath ? Promise.resolve('') : readLogTail(hostLogPath, lineCount),
  ])
  const combined = hostLines
    ? `${guiLines}\n--- Session Host (${path.basename(hostLogPath)}) ---\n${hostLines}`
    : guiLines
  return redactForReport(combined)
}

function buildDescriptionSection(payload: FeedbackPayload) {
  return `## Description\n\n${payload.description || '_No description provided._'}`
}

function buildSystemInfoSection(payload: FeedbackPayload) {
  if (!payload.includeSystemInfo) return undefined

  const info = collectDiagnostics()
  return [
    '## System Info',
    '',
    `| Field | Value |`,
    `|-------|-------|`,
    `| OS | ${info.os} |`,
    `| App Version | ${info.appVersion} |`,
    `| Electron | ${info.electronVersion} |`,
    `| Node.js | ${info.nodeVersion} |`,
    `| Arch | ${info.arch} |`,
  ].join('\n')
}

function buildModelInfoSection(payload: FeedbackPayload) {
  if (!payload.includeModelInfo || !(payload.activeModel ?? payload.activeProvider)) {
    return undefined
  }

  const modelLines = ['## Model Info', '']
  if (payload.activeProvider) modelLines.push(`- **Provider:** ${payload.activeProvider}`)
  if (payload.activeModel) modelLines.push(`- **Model:** ${payload.activeModel}`)
  return modelLines.join('\n')
}

function buildErrorContextSection(payload: FeedbackPayload) {
  if (!payload.includeErrorContext || !payload.lastErrorContext) return undefined

  const ctx = payload.lastErrorContext
  const errorLines = [
    '## Error Context',
    '',
    `- **Code:** \`${ctx.code}\``,
    `- **Message:** ${ctx.userMessage}`,
  ]
  if (ctx.suggestion) errorLines.push(`- **Suggestion:** ${ctx.suggestion}`)
  errorLines.push(
    '',
    '<details><summary>Raw error</summary>',
    '',
    '```',
    // The detail can carry provider output or paths, so it gets the same redaction as the logs.
    redactForReport(userFacingErrorDetail(ctx.message)),
    '```',
    '',
    '</details>',
  )
  return errorLines.join('\n')
}

function buildLastMessageSection(payload: FeedbackPayload) {
  if (!payload.includeLastMessage || !payload.lastUserMessage) return undefined

  return [
    '## Last User Message',
    '',
    '<details><summary>Message content</summary>',
    '',
    '```',
    payload.lastUserMessage,
    '```',
    '',
    '</details>',
  ].join('\n')
}

async function buildLogsSection(payload: FeedbackPayload) {
  if (!payload.includeLogs) return undefined

  const logs = await readRecentLogs(FEEDBACK.DEFAULT_LOG_LINE_COUNT)
  if (!logs) return undefined

  return [
    '## Recent Logs',
    '',
    `<details><summary>Last ${FEEDBACK.DEFAULT_LOG_LINE_COUNT} distinct lines of each log (secrets and home folder removed)</summary>`,
    '',
    '```',
    logs,
    '```',
    '',
    '</details>',
  ].join('\n')
}

function appendMarkdownSection(sections: string[], section: string | undefined) {
  if (section) sections.push(section)
}

async function buildMarkdownBody(payload: FeedbackPayload) {
  const sections = [buildDescriptionSection(payload)]
  appendMarkdownSection(sections, buildSystemInfoSection(payload))
  appendMarkdownSection(sections, buildModelInfoSection(payload))
  appendMarkdownSection(sections, buildErrorContextSection(payload))
  appendMarkdownSection(sections, buildLastMessageSection(payload))
  appendMarkdownSection(sections, await buildLogsSection(payload))

  return sections.join('\n\n')
}

export function registerFeedbackHandlers() {
  typedHandle('feedback:check-gh', () =>
    Effect.gen(function* () {
      // A failed command answers false; it is not an IPC failure.
      const ghAvailable = yield* Effect.promise(() =>
        execFilePromise('which', ['gh']).then(
          () => true,
          () => false,
        ),
      )
      if (!ghAvailable) {
        return { available: false, authenticated: false }
      }

      const authenticated = yield* Effect.promise(() =>
        execFilePromise('gh', ['auth', 'status'], { env: getSourceControlCliEnv() }).then(
          () => true,
          () => false,
        ),
      )
      return { available: true, authenticated }
    }),
  )

  typedHandle('feedback:collect-diagnostics', () => Effect.sync(() => collectDiagnostics()))

  typedHandle('feedback:get-recent-logs', (_event, lineCount) =>
    Effect.promise(() => readRecentLogs(lineCount)),
  )

  typedHandle('feedback:generate-markdown', (_event, payload) =>
    Effect.promise(() => buildMarkdownBody(payload)),
  )

  typedHandle('feedback:submit', (_event, payload) =>
    Effect.gen(function* () {
      const markdown = yield* Effect.promise(() => buildMarkdownBody(payload))
      const baseArgs = [
        'issue',
        'create',
        '--repo',
        FEEDBACK_REPO,
        '--title',
        payload.title,
        '--body',
        markdown,
      ]

      const env = getSourceControlCliEnv()

      // Try with label first, fall back without if label doesn't exist in repo
      const stdoutResult = yield* Effect.tryPromise({
        try: async () => {
          try {
            const result = await execFilePromise('gh', [...baseArgs, '--label', payload.category], {
              env,
            })
            return result.stdout
          } catch {
            const result = await execFilePromise('gh', baseArgs, { env })
            return result.stdout
          }
        },
        catch: (error) => (error instanceof Error ? error.message : String(error)),
      })

      const urlMatch = stdoutResult.match(/https:\/\/github\.com\/\S+/)
      const issueUrl = urlMatch ? urlMatch[0].trim() : undefined

      logger.info('feedback issue created', { issueUrl })
      return {
        success: true,
        ...(issueUrl ? { issueUrl } : {}),
      } satisfies FeedbackSubmitResult
    }).pipe(
      Effect.catch((errorMessage) =>
        Effect.sync(() => {
          logger.error('failed to create feedback issue', { error: errorMessage })
          return { success: false, error: errorMessage } satisfies FeedbackSubmitResult
        }),
      ),
    ),
  )
}
