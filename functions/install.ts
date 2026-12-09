/**
 * Cloudflare Pages Function for `https://openwaggle.ai/install` and `/install/`: the one-line
 * installer's short address. It redirects to the raw script and counts the fetch; the behavior
 * lives in `functions/_lib/install-script.ts`. A Function, not a `_redirects` rule, because
 * Pages applies no `_redirects` rule to a path a Function serves, and only a Function can count.
 */
import type { StatisticsFunctionContext } from './_lib/handler'
import { handleInstallScriptRequest } from './_lib/install-script'

export function onRequest(context: StatisticsFunctionContext) {
  return handleInstallScriptRequest(context.request, context.env, context)
}
