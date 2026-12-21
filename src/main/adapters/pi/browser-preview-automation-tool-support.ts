import { utf8ByteLength } from '@shared/utils/utf8-byte-length'
import type {
  AgentToolResult,
  AgentToolUpdateCallback,
  ExtensionContext,
} from '@earendil-works/pi-coding-agent'
import type { AgentAuthorizationMode } from '@shared/types/agent-authorization'
import {
  BROWSER_PREVIEW_ACTION_STOPPED,
  BROWSER_PREVIEW_AUTOMATION_LIMITS,
} from '@shared/types/browser-preview-automation'
import { Cause, Effect, Exit } from 'effect'
import type { Effect as EffectType } from 'effect/Effect'
import { BrowserPreviewAutomationNotices } from '../../ports/browser-preview-automation-service'
import { runEffectExitWithAbortSignal } from '../../utils/run-effect-with-abort-signal'
import { getOpenWaggleAuthorize } from './agent-kernel/openwaggle-authorize-channel'

const PREVIEW_REQUESTER_ID = 'openwaggle:browser-preview'
const PREVIEW_REQUESTER = 'OpenWaggle browser preview'
const APPROVAL_ARGUMENT_BYTES = 4 * 1_024

export interface BrowserPreviewToolDetails {
  readonly kind: 'browser-preview'
  readonly operation: string
  readonly result: unknown
}

function serialize(value: unknown) {
  if (value === undefined) return '{}'
  const serialized = JSON.stringify(value)
  return serialized ?? 'null'
}

function boundedApprovalArguments(value: unknown) {
  const serialized = serialize(value)
  if (utf8ByteLength(serialized) <= APPROVAL_ARGUMENT_BYTES) return serialized
  return `${serialized.slice(0, APPROVAL_ARGUMENT_BYTES)}…`
}

/** The access mode the Session's Run has now, read at each call (agent-authorization-mode.ts). */
export type BrowserPreviewAuthorizationModeResolver = () => Promise<AgentAuthorizationMode>

/** What a browser tool answers in a Run that has no one to approve it and must ask. */
export const BROWSER_PREVIEW_NEEDS_APPROVER =
  'This Session uses Ask for Approval, and this Run has no one to approve a browser action, so the action did not run. Set the Session to YOLO (Full Access) to let the agent use the browser without approval.'

/**
 * Whether a browser tool call may run. A Run asks through the OpenWaggle authorize channel, which
 * lets a YOLO Session through by itself. Every Run OpenWaggle starts has it, with or without a
 * desktop app: the approval waits in the Session Host for `openwaggle run`'s terminal,
 * `hive approval-respond` or an app that connects (ADR 0094). A Pi session with no UI to ask
 * through, which no Run has today, runs the action only when the Session's access lets tools run
 * without an approver, and refuses otherwise.
 */
export async function authorizeBrowserPreviewTool(input: {
  readonly resolveAuthorizationMode: BrowserPreviewAuthorizationModeResolver
  readonly operation: string
  readonly params: unknown
  readonly ctx: ExtensionContext
  readonly signal?: AbortSignal
}) {
  if (!input.ctx.hasUI) {
    if ((await input.resolveAuthorizationMode()) === 'yolo') return true
    throw new Error(BROWSER_PREVIEW_NEEDS_APPROVER)
  }
  const title = `Allow ${input.operation}?`
  const message = [
    'This agent wants to access the collaborative browser preview.',
    `Action: ${input.operation}`,
    `Arguments: ${boundedApprovalArguments(input.params)}`,
  ].join('\n')
  const authorize = getOpenWaggleAuthorize(input.ctx.ui)
  if (authorize) {
    return authorize({
      title,
      message,
      scopeKey: {
        requesterId: PREVIEW_REQUESTER_ID,
        requester: PREVIEW_REQUESTER,
        capability: 'browser.preview',
        resource: input.operation,
      },
      ...(input.signal ? { signal: input.signal } : {}),
    })
  }
  return input.ctx.ui.confirm(
    title,
    `${message}\n\nThis approval applies only to this call.`,
    input.signal ? { signal: input.signal } : {},
  )
}

export function deniedBrowserPreviewResult(operation: string) {
  const value: AgentToolResult<BrowserPreviewToolDetails> & { readonly isError: true } = {
    content: [{ type: 'text', text: `Browser preview action "${operation}" was denied.` }],
    details: { kind: 'browser-preview', operation, result: null },
    isError: true,
  }
  return value
}

export function browserPreviewTextResult(operation: string, result: unknown) {
  const text = serialize(result)
  if (utf8ByteLength(text) > BROWSER_PREVIEW_AUTOMATION_LIMITS.RESULT_BYTES) {
    throw new Error('Browser preview result exceeded the 64 KB result limit.')
  }
  const value: AgentToolResult<BrowserPreviewToolDetails> = {
    content: [{ type: 'text', text }],
    details: { kind: 'browser-preview', operation, result },
  }
  return value
}

/**
 * Runs a browser operation. With `update`, what the operation waits for (the Session Host's first
 * browser download, ADR 0094) shows in the tool's row while it runs. An operation Stop or Ctrl-C
 * ends fails with the words its action timeline records, not Effect's "All fibers interrupted
 * without error": an interruption or an AbortError once the signal aborted. An error of its own
 * keeps its message, even when it came after Stop.
 */
export async function runBrowserPreviewEffect<A>(
  effect: EffectType<A, Error>,
  signal?: AbortSignal,
  update?: { readonly operation: string; readonly send: AgentToolUpdateCallback | undefined },
) {
  const send = update?.send
  const run =
    update === undefined || send === undefined
      ? effect
      : effect.pipe(
          Effect.provideService(
            BrowserPreviewAutomationNotices,
            BrowserPreviewAutomationNotices.of({
              notify: (message) =>
                send({
                  content: [{ type: 'text', text: message }],
                  details: { kind: 'browser-preview', operation: update.operation, result: null },
                }),
            }),
          ),
        )
  const exit = await runEffectExitWithAbortSignal(run, signal)
  if (Exit.isSuccess(exit)) return exit.value
  const error = Cause.squash(exit.cause)
  if (signal?.aborted === true && (Cause.hasInterruptsOnly(exit.cause) || isAbortError(error))) {
    throw new Error(BROWSER_PREVIEW_ACTION_STOPPED, { cause: error })
  }
  throw error
}

/** A failure that only says the operation was aborted, as a fetch or Playwright call says it. */
function isAbortError(error: unknown) {
  return error instanceof Error && error.name === 'AbortError'
}
