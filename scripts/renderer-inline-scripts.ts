/**
 * The renderer page electron-vite built, against the window's Content Security Policy, which
 * allows no inline script: the page has none, and loads its startup script (the cached interface
 * scale, scripts/vite/startup-script.ts) by path from the file the build wrote beside it. A build
 * step that inlines a script, or drops the startup script, fails `bun run check` instead of
 * blanking the startup scale in packaged builds.
 */
const SCRIPT_ELEMENT = /<script(\s[^>]*)?>[\s\S]*?<\/script>/giu
const SOURCE_ATTRIBUTE = /\ssrc\s*=/iu

/** How many inline scripts `html` holds. */
export function inlineScriptCount(html: string) {
  return [...html.matchAll(SCRIPT_ELEMENT)].filter(
    (match) => !SOURCE_ATTRIBUTE.test(match[1] ?? ''),
  ).length
}

/** Why the built page breaks its CSP or misses its startup script, or nothing when it does not. */
export function builtRendererPageFailures(input: {
  readonly html: string
  readonly page: string
  readonly startupScript: string
  readonly startupScriptWritten: boolean
}) {
  const failures: string[] = []
  const inline = inlineScriptCount(input.html)
  if (inline > 0) {
    failures.push(`${input.page} has ${String(inline)} inline scripts; the CSP allows none.`)
  }
  if (!input.html.includes(`src="./${input.startupScript}"`)) {
    failures.push(`${input.page} does not load ./${input.startupScript} with a <script src>.`)
  }
  if (!input.startupScriptWritten) {
    failures.push(`The build did not write ${input.startupScript} beside ${input.page}.`)
  }
  return failures
}
