import { matchBy } from '@openwaggle/ts-match'
import { TIME_UNIT } from '@shared/constants/time'
import { Schema } from '@shared/schema'
import type { JsonValue } from '@shared/types/json'
import type { SessionHostEventPayload } from '@shared/types/session-host-event'
import type { AgentTransportEvent } from '@shared/types/stream'

const SUMMARY_MAX_LENGTH = 120
const ELLIPSIS = '…'

export interface RunCliPresenterOutput {
  readonly reply: (text: string) => void
  readonly stderr: (text: string) => void
}

function truncate(value: string) {
  const singleLine = value.replace(/\s+/g, ' ').trim()
  return singleLine.length > SUMMARY_MAX_LENGTH
    ? `${singleLine.slice(0, SUMMARY_MAX_LENGTH - ELLIPSIS.length)}${ELLIPSIS}`
    : singleLine
}

function isJsonObject(value: JsonValue | undefined): value is Readonly<Record<string, JsonValue>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const SUMMARY_ARGUMENT_KEYS = [
  'command',
  'path',
  'file_path',
  'filePath',
  'pattern',
  'url',
  'query',
]

/**
 * What a browser tool tells the person while it waits, such as the Session Host's first browser
 * download (ADR 0094): an update with text and no result yet. Other tools' updates are partial
 * output, which the terminal never shows.
 */
const browserToolNoticeSchema = Schema.Struct({
  content: Schema.Tuple([Schema.Struct({ type: Schema.Literal('text'), text: Schema.String })]),
  details: Schema.Struct({ kind: Schema.Literal('browser-preview'), result: Schema.Null }),
})

function browserToolNotice(partialResult: JsonValue) {
  return Schema.is(browserToolNoticeSchema)(partialResult)
    ? partialResult.content[0].text
    : undefined
}

/** A one-line description of a tool call's arguments for terminal progress output. */
export function summarizeToolArguments(args: JsonValue | undefined) {
  if (args === undefined || args === null) return ''
  if (isJsonObject(args)) {
    for (const key of SUMMARY_ARGUMENT_KEYS) {
      const value = args[key]
      if (typeof value === 'string' && value.trim().length > 0) return truncate(value)
    }
  }
  return truncate(JSON.stringify(args))
}

/** A wait in minutes once it is a minute or more ("7 min 40 s"), else in seconds ("23 s"). */
function waitDuration(delayMs: number) {
  const seconds = Math.ceil(delayMs / TIME_UNIT.MILLISECONDS_PER_SECOND)
  if (seconds < TIME_UNIT.SECONDS_PER_MINUTE) return `${String(seconds)} s`
  const minutes = Math.floor(seconds / TIME_UNIT.SECONDS_PER_MINUTE)
  const rest = seconds % TIME_UNIT.SECONDS_PER_MINUTE
  return rest === 0 ? `${String(minutes)} min` : `${String(minutes)} min ${String(rest)} s`
}

/**
 * A retry's progress line. A provider's rate-limit wait names its length, since it can last minutes
 * (#735): attempt 0 waits out another Run's limit, a later attempt is this Run's own retry.
 */
function retryNote(retry: Extract<AgentTransportEvent, { readonly type: 'auto_retry_start' }>) {
  const attempt = `attempt ${String(retry.attempt)}/${String(retry.maxAttempts)}`
  if (retry.rateLimitedBy === undefined) {
    return `openwaggle: retrying (${attempt}): ${truncate(retry.errorMessage)}`
  }
  const wait = waitDuration(retry.delayMs)
  return retry.attempt === 0
    ? `openwaggle: rate limited by ${retry.rateLimitedBy}, continuing in ${wait}`
    : `openwaggle: rate limited by ${retry.rateLimitedBy}, retrying in ${wait} (${attempt})`
}

/**
 * Renders one Run's Session Host events as a readable terminal transcript: the assistant's
 * reply goes to stdout, while progress and diagnostics go to stderr.
 */
export class RunCliPresenter {
  private stdoutLineOpen = false
  /** Notices already shown, by tool call, so a repeated one is not shown again. */
  private readonly shownNotices = new Set<string>()

  private readonly output: RunCliPresenterOutput

  constructor(output: RunCliPresenterOutput) {
    this.output = output
  }

  /** Keep stderr progress lines from splitting a partially written stdout line. */
  private note(text: string) {
    this.endReplyLine()
    this.output.stderr(`${text}\n`)
  }

  private reply(text: string) {
    if (text.length === 0) return
    this.output.reply(text)
    this.stdoutLineOpen = !text.endsWith('\n')
  }

  endReplyLine() {
    if (!this.stdoutLineOpen) return
    this.output.reply('\n')
    this.stdoutLineOpen = false
  }

  /** A whole reply read from the Session rather than streamed, on lines of its own. */
  recoveredReply(text: string) {
    this.endReplyLine()
    this.reply(text)
    this.endReplyLine()
  }

  started(input: { readonly sessionId: string; readonly projectPath: string }) {
    this.note(`openwaggle: started Session ${input.sessionId} in ${input.projectPath}`)
  }

  status(text: string) {
    this.note(`openwaggle: ${text}`)
  }

  present(payload: SessionHostEventPayload) {
    if (payload.kind === 'session-transport') {
      this.presentTransport(payload.event)
      return
    }
    // Launch progress repeats its stages; only a failure is worth a line in the terminal.
    if (payload.kind === 'session-worktree-launch' && payload.event.type === 'failure') {
      this.note(`openwaggle: worktree setup failed: ${payload.event.errorMessage}`)
    }
  }

  private presentTransport(event: AgentTransportEvent) {
    matchBy(event, 'type')
      .with('message_update', (update) => {
        if (update.assistantMessageEvent.type === 'text_delta') {
          this.reply(update.assistantMessageEvent.delta)
        }
      })
      .with('message_end', (end) => {
        if (end.role === 'assistant') this.endReplyLine()
      })
      .with('tool_execution_start', (start) => {
        const summary = summarizeToolArguments(start.args)
        this.note(`• ${start.toolName}${summary ? ` ${summary}` : ''}`)
      })
      .with('tool_execution_update', (update) => {
        const notice = browserToolNotice(update.partialResult)
        const key = `${update.toolCallId}\u0000${notice ?? ''}`
        if (notice === undefined || this.shownNotices.has(key)) return
        this.shownNotices.add(key)
        this.note(`  ${notice}`)
      })
      .with('tool_execution_end', (end) => {
        if (end.isError) this.note(`  ${end.toolName} failed`)
      })
      .with('auto_retry_start', (retry) => this.note(retryNote(retry)))
      .with('compaction_start', () => this.note('openwaggle: compacting context'))
      .with('compaction_end', (end) => {
        if (end.errorMessage) this.note(`openwaggle: compaction failed: ${end.errorMessage}`)
      })
      .with('agent_end', (end) => {
        // An aborted Run is reported once, as interrupted, when it settles.
        if (end.error && !end.willRetry && end.reason !== 'aborted') {
          this.note(`openwaggle: error: ${end.error.message}`)
        }
      })
      .otherwise(() => undefined)
  }
}
