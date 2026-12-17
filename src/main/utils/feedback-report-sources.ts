/**
 * What a feedback report reads from the process that writes it: its versions and the recent lines
 * of a log. The desktop window reads its own; the Session Host answers for itself (ADR 0079).
 */
import * as FileSystem from 'effect/FileSystem'
import { createErrorReportPathScrubber } from '@shared/error-reporting/error-report-rules'
import type { DiagnosticsInfo } from '@shared/types/feedback'
import { homeDirectory, osRelease, temporaryDirectory } from '../adapters/platform/platform-info'
import { appLifecycle } from '../desktop-shell/app-lifecycle'
import { runPlatformEffect } from '../platform/platform-services'
import { redactSensitiveText } from '@shared/utils/redact'

function humanOsName() {
  const platform = process.platform
  if (platform === 'darwin') return `macOS ${osRelease()}`
  if (platform === 'win32') return `Windows ${osRelease()}`
  if (platform === 'linux') return `Linux ${osRelease()}`
  return `${platform} ${osRelease()}`
}

/** This process's OS, app, Electron and Node versions. */
export function collectDiagnostics() {
  const diagnostics: DiagnosticsInfo = {
    os: humanOsName(),
    appVersion: appLifecycle.version(),
    electronVersion: process.versions.electron,
    nodeVersion: process.versions.node,
    arch: process.arch,
  }
  return diagnostics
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

/** The log's most recent distinct lines, or nothing when it cannot be read. */
export async function readLogTail(filePath: string, lineCount: number) {
  try {
    const content = await runPlatformEffect(
      FileSystem.FileSystem.use((fs) => fs.readFileString(filePath, 'utf8')),
    )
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
export function redactForReport(text: string) {
  const scrubPaths = createErrorReportPathScrubber({
    homeDirectory: homeDirectory(),
    temporaryDirectory: temporaryDirectory(),
  })
  return scrubPaths(redactSensitiveText(text))
}
