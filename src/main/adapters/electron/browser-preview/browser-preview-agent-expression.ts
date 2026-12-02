import type { BrowserPreviewAutomationEvaluateInput } from '@shared/types/browser-preview-automation'
import { browserPreviewCdpEvaluationValue } from './browser-preview-automation-cdp-result'
import type { CdpCommandParams } from './browser-preview-cdp-input-params'

type CdpSend = (method: string, params?: CdpCommandParams) => Promise<unknown>

/**
 * Evaluates the JavaScript expression the agent's browser tool asked to run (the `evaluate`
 * action): model-authored content the user's agent sends, the way codemode runs its scripts, never
 * OpenWaggle's own code. It is the only browser automation that runs JavaScript from a string;
 * OpenWaggle's own page code is typed page functions (`browser-preview-page-function-call.ts`).
 */
export async function evaluateBrowserPreviewAgentExpression(
  send: CdpSend,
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
