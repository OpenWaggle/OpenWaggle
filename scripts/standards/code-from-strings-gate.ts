/**
 * The code-from-strings rule's text gate (scripts/standards/code-from-strings.ts): only a file that
 * passes it is parsed.
 */
/**
 * A cheap text gate: a file holding none of these cannot hold a sink the parse would find, so it is
 * not parsed. It is wider than the sinks (any `eval`, `Function`, `argv`, `Worker`, `data:` or flag
 * string), so it only saves time; about one code file in five passes it.
 */
const MAY_RUN_SOURCE =
  /eval|Function|constructor\s*\(|\bvm\b|executeJavaScript|addInitScript|addScriptTag|waitForFunction|Runtime\.|Page\.addScript|new\s+(?:Blob|File)\b|data:|set(?:Timeout|Interval|Immediate)\s*\(\s*(?:["'`]|[A-Z][A-Z\d_]+\b)|["'`](?:-e|-p|-pe|-ep|--print|--input-type|-)["'`=]|\s(?:-e|-p|-pe|--print|--input-type)(?=[\s=]|$)|argv|Worker/mu
/**
 * More gate text, tested apart because one more alternative in MAY_RUN_SOURCE costs it its fast
 * scan: a heredoc or `-` handing a runtime standard input, and a function's own constructor.
 */
const STDIN_TEXT = [" -'", ' -"', ' -`', 'node - ', 'bun - ', 'deno - ', 'tsx - ']
const MAY_CONSTRUCT_FUNCTION = /\)\s*\.constructor\b/u

/** `setTimeout(code, …)`: a timer given a name, which the parse follows to its declaration. */
const TIMER_NAME = /\bset(?:Timeout|Interval|Immediate)\s*\(\s*([A-Za-z_$][\w$]*)\s*[,)]/gu
const TIMERS = ['setTimeout', 'setInterval', 'setImmediate']
const DECLARATION_KEYWORDS = ['const', 'let', 'var']

/** A second gate: a timer handed a name the file declares, which may hold a string. */
function timerReadsDeclaration(contents: string) {
  if (!TIMERS.some((timer) => contents.includes(timer))) return false
  return [...contents.matchAll(TIMER_NAME)].some(([, name]) =>
    DECLARATION_KEYWORDS.some((keyword) => contents.includes(`${keyword} ${name ?? ''}`)),
  )
}

/** Whether the file may hold a sink, so is worth parsing. */
export function mayRunSource(contents: string) {
  return (
    MAY_RUN_SOURCE.test(contents) ||
    contents.includes('<<') ||
    (contents.includes(' -') && STDIN_TEXT.some((text) => contents.includes(text))) ||
    (contents.includes('.constructor') && MAY_CONSTRUCT_FUNCTION.test(contents)) ||
    timerReadsDeclaration(contents)
  )
}
