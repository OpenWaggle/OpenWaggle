import type { SinkKind } from './code-from-strings-sinks'

/**
 * The only functions that may hand a page source text, by file (maintainer decision on the
 * TypeScript-only change, .agents/standards.md Electron runtime):
 *
 * - `runBrowserPreviewIsolatedWorldScript`, the one `executeJavaScriptInIsolatedWorld` caller: it
 *   runs a script the main build emits from typed modules, read by path and unmodified, then a typed
 *   no-argument function serialized with `fn.toString()`, nothing spliced.
 * - `evaluateBrowserPreviewAgentExpression`: the expression the agent's browser tool asks to
 *   evaluate, which the model writes, as codemode scripts are.
 *
 * Playwright's own InjectedScript reaches the page only from
 * `browser-preview-playwright-runtime.ts`, which reads it from the installed package and hands it,
 * unmodified, to its own `Runtime.callFunctionOn`, with OpenWaggle's values as arguments; the rule
 * does not flag that, and no shared helper takes a function declaration as text. Every other
 * `executeJavaScript*` and `Runtime.evaluate` fails.
 */
const BROWSER_PREVIEW = 'src/main/adapters/electron/browser-preview'
/** The browser automation both the desktop app's browser and the Host's headless one use. */
const SHARED_BROWSER_PREVIEW = 'src/main/adapters/browser-preview'
const PAGE_SOURCE_SENDERS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  [
    `${BROWSER_PREVIEW}/browser-preview-isolated-world-script.ts`,
    new Set(['runBrowserPreviewIsolatedWorldScript']),
  ],
  [
    `${SHARED_BROWSER_PREVIEW}/browser-preview-agent-expression.ts`,
    new Set(['evaluateBrowserPreviewAgentExpression']),
  ],
])
const PAGE_SOURCE_KINDS: ReadonlySet<string> = new Set<SinkKind>([
  'execute-javascript',
  'cdp-evaluate-string',
])

export function isAcceptedPageSourceSender(file: string, kind: string, owner: string | undefined) {
  return (
    PAGE_SOURCE_KINDS.has(kind) &&
    owner !== undefined &&
    PAGE_SOURCE_SENDERS.get(file)?.has(owner) === true
  )
}
