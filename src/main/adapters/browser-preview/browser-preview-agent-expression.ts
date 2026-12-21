import type { BrowserPreviewAutomationEvaluateInput } from '@shared/types/browser-preview-automation'
import { BrowserPreviewActionNotPerformedError } from '../../ports/browser-preview-automation-service'
import {
  browserPreviewCdpCompileError,
  browserPreviewCdpEvaluationValue,
} from './browser-preview-automation-cdp-result'

/** The `Runtime.evaluate` fields this sends. */
interface AgentExpressionEvaluateParams {
  readonly expression: string
  readonly awaitPromise: boolean
  readonly returnByValue: boolean
  readonly userGesture: boolean
  readonly timeout: number
}

/** The `Runtime.compileScript` fields this sends. */
interface AgentExpressionCompileParams {
  readonly expression: string
  readonly sourceURL: string
  readonly persistScript: boolean
}

/** One of the two CDP commands this sends. */
type AgentExpressionCommand =
  | { readonly method: 'Runtime.compileScript'; readonly params: AgentExpressionCompileParams }
  | { readonly method: 'Runtime.evaluate'; readonly params: AgentExpressionEvaluateParams }

/**
 * Sends one CDP command: the desktop browser's debugger and the Host's headless browser's typed CDP
 * session (ADR 0094) both take these.
 */
type AgentExpressionSend = (command: AgentExpressionCommand) => Promise<unknown>

/**
 * Evaluates the JavaScript expression the agent's browser tool asked to run (the `evaluate`
 * action): model-authored content the user's agent sends, the way codemode runs its scripts, never
 * OpenWaggle's own code. It is the only browser automation that runs JavaScript from a string;
 * OpenWaggle's own page code is typed page functions (`browser-preview-page-function-call.ts`).
 *
 * The expression is compiled first, without running: a syntax error then fails definitely, since
 * no code ran (#581). A script that throws once it runs may have acted first, so its failure stays
 * uncertain with the JavaScript error in its message.
 */
export async function evaluateBrowserPreviewAgentExpression(
  send: AgentExpressionSend,
  input: Pick<
    BrowserPreviewAutomationEvaluateInput,
    'expression' | 'awaitPromise' | 'returnByValue'
  >,
  timeoutMs: number,
) {
  const syntaxError = browserPreviewCdpCompileError(
    await send({
      method: 'Runtime.compileScript',
      params: { expression: input.expression, sourceURL: '', persistScript: false },
    }),
  )
  if (syntaxError !== null) {
    throw new BrowserPreviewActionNotPerformedError(
      `Browser preview JavaScript did not parse, so none of it ran: ${syntaxError}`,
    )
  }
  return browserPreviewCdpEvaluationValue(
    await send({
      method: 'Runtime.evaluate',
      params: {
        expression: input.expression,
        awaitPromise: input.awaitPromise ?? true,
        returnByValue: input.returnByValue ?? true,
        userGesture: true,
        timeout: timeoutMs,
      },
    }),
  )
}
