import { execFile } from 'node:child_process'
import path from 'node:path'
import { isMatching, P } from '@diegogbrisa/ts-match'
import { BASE_TEN } from '@shared/constants/math'
import { BYTES_PER_KIBIBYTE, FEEDBACK } from '@shared/constants/resource-limits'
import type {
  FeedbackPayload,
  FeedbackSubmitResult,
  SessionHostDiagnostics,
} from '@shared/types/feedback'
import * as Effect from 'effect/Effect'
import { invokeConfiguredHostUi } from '../application/gui-session-command-router'
import { getSourceControlCliEnv } from '../env'
import { createLogger, getLogFilePath, sessionHostLogPathFor } from '../logger'
import { userFacingErrorDetail } from '../utils/describe-error'
import { collectDiagnostics, readLogTail, redactForReport } from '../utils/feedback-report-sources'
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

/** How long a report waits for the Session Host's half before it reads the Host log itself. */
const HOST_DIAGNOSTICS_TIMEOUT_MS = 5_000

const hostDiagnosticsPattern = {
  os: P.string,
  appVersion: P.string,
  electronVersion: P.string,
  nodeVersion: P.string,
  arch: P.string,
  logName: P.string,
  recentLogs: P.string,
}

/**
 * The Session Host's versions and recent log lines, from the Host itself (ADR 0079). Undefined
 * when it does not answer in time, so a report about a stuck or stopped Host still works.
 */
async function readHostDiagnostics(lineCount: number) {
  let timer: NodeJS.Timeout | undefined
  const timeout = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), HOST_DIAGNOSTICS_TIMEOUT_MS)
  })
  const answer = invokeConfiguredHostUi('feedback:get-host-diagnostics', [lineCount]).then(
    (remote) => (remote.handled ? remote.result : undefined),
    (error: unknown) => {
      logger.warn('Session Host diagnostics were not available for a feedback report', {
        error: error instanceof Error ? error.message : String(error),
      })
      return undefined
    },
  )
  try {
    const result = await Promise.race([answer, timeout])
    return isMatching(hostDiagnosticsPattern, result) ? result : undefined
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Without an answer from the Session Host, its log beside the window's, read here as before
 * ADR 0079: the same folder holds both when the Host runs on this computer.
 */
async function readLocalHostLog(guiLogPath: string, lineCount: number) {
  const hostLogPath = sessionHostLogPathFor(guiLogPath)
  if (hostLogPath === guiLogPath) return { logName: '', recentLogs: '' }
  return {
    logName: path.basename(hostLogPath),
    recentLogs: await readLogTail(hostLogPath, lineCount),
  }
}

/** Recent GUI and Session Host log lines; run failures are recorded by the Host (ADR 0037). */
async function readRecentLogs(
  lineCount: number,
  host: Pick<SessionHostDiagnostics, 'logName' | 'recentLogs'> | undefined,
) {
  const logPath = getLogFilePath()
  if (!logPath) return ''

  const [guiLines, hostLog] = await Promise.all([
    readLogTail(logPath, lineCount),
    host ?? readLocalHostLog(logPath, lineCount),
  ])
  const combined = hostLog.recentLogs
    ? `${guiLines}\n--- Session Host (${hostLog.logName}) ---\n${hostLog.recentLogs}`
    : guiLines
  return redactForReport(combined)
}

/** The parts of a report that come from the Session Host, fetched once per report. */
interface ReportSources {
  readonly host: SessionHostDiagnostics | undefined
}

async function readReportSources(payload: FeedbackPayload) {
  const needsHost = payload.includeSystemInfo || payload.includeLogs
  const sources: ReportSources = {
    host: needsHost
      ? await readHostDiagnostics(payload.includeLogs ? FEEDBACK.DEFAULT_LOG_LINE_COUNT : 0)
      : undefined,
  }
  return sources
}

function buildDescriptionSection(payload: FeedbackPayload) {
  return `## Description\n\n${payload.description || '_No description provided._'}`
}

function buildSystemInfoSection(payload: FeedbackPayload, sources: ReportSources) {
  if (!payload.includeSystemInfo) return undefined

  const info = collectDiagnostics()
  const host = sources.host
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
    ...(host
      ? [
          `| Session Host | ${host.appVersion} on ${host.os} ${host.arch}, Node.js ${host.nodeVersion} |`,
        ]
      : []),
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

async function buildLogsSection(payload: FeedbackPayload, sources: ReportSources) {
  if (!payload.includeLogs) return undefined

  const logs = await readRecentLogs(FEEDBACK.DEFAULT_LOG_LINE_COUNT, sources.host)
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
  const sources = await readReportSources(payload)
  const sections = [buildDescriptionSection(payload)]
  appendMarkdownSection(sections, buildSystemInfoSection(payload, sources))
  appendMarkdownSection(sections, buildModelInfoSection(payload))
  appendMarkdownSection(sections, buildErrorContextSection(payload))
  appendMarkdownSection(sections, buildLastMessageSection(payload))
  appendMarkdownSection(sections, await buildLogsSection(payload, sources))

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
    Effect.promise(async () => readRecentLogs(lineCount, await readHostDiagnostics(lineCount))),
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
