import type { BrowserPreviewAutomationEvaluateInput } from '@shared/types/browser-preview-automation'
import { browserPreviewCdpEvaluationValue } from './browser-preview-automation-cdp-result'

/** The `Runtime.evaluate` fields this sends. */
interface AgentExpressionEvaluateParams {
  readonly expression: string
  readonly awaitPromise: boolean
  readonly returnByValue: boolean
  readonly userGesture: boolean
  readonly timeout: number
}

/**
 * Sends the one CDP command this needs: the desktop browser's debugger and the Host's headless
 * browser's typed CDP session (ADR 0091) both take it.
 */
type RuntimeEvaluateSend = (
  method: 'Runtime.evaluate',
  params: AgentExpressionEvaluateParams,
) => Promise<unknown>

/**
 * Evaluates the JavaScript expression the agent's browser tool asked to run (the `evaluate`
 * action): model-authored content the user's agent sends, the way codemode runs its scripts, never
 * OpenWaggle's own code. It is the only browser automation that runs JavaScript from a string;
 * OpenWaggle's own page code is typed page functions (`browser-preview-page-function-call.ts`).
 */
export async function evaluateBrowserPreviewAgentExpression(
  send: RuntimeEvaluateSend,
  input: Pick<
    BrowserPreviewAutomationEvaluateInput,
    'expression' | 'awaitPromise' | 'returnByValue'
  >,
  timeoutMs: number,
) {
  return browserPreviewCdpEvaluationValue(
    await send('Runtime.evaluate', {
      expression: input.expression,
      awaitPromise: input.awaitPromise ?? true,
      returnByValue: input.returnByValue ?? true,
      userGesture: true,
      timeout: timeoutMs,
    }),
  )
}
