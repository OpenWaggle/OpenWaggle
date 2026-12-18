import { describe, expect, it } from 'vitest'
import { collectCodeFromStringsViolations } from '../standards/code-from-strings'

function kindsOf(source: string) {
  return collectCodeFromStringsViolations('src/main/sink.ts', source).map(
    (violation) => /^\[([a-z-]+)\]/u.exec(violation.message)?.[1],
  )
}

describe('no code run from strings: in-process and in-page sinks', () => {
  it.each([
    ['eval-call', "eval('1')"],
    ['eval-call', "(0, eval)('1')"],
    ['eval-call', 'globalThis.eval(code)'],
    ['eval-call', "window['eval'](code)"],
    ['eval-call', 'const run = eval'],
    ['eval-call', 'inputs.map(eval)'],
    ['eval-call', 'Reflect.apply(eval, undefined, [code])'],
    ['function-constructor', "new Function('a', 'return a')"],
    ['function-constructor', "Function('return this')()"],
    ['function-constructor', 'new globalThis.Function(code)'],
    [
      'function-constructor',
      'const AsyncFunction = Object.getPrototypeOf(async () => undefined).constructor\nnew AsyncFunction("tools", code)',
    ],
    ['function-constructor', 'Reflect.construct(Function, [code])'],
    ['function-constructor', "fn.constructor('return 1')"],
    // A function's own constructor kept in a const, whatever its name.
    [
      'function-constructor',
      "const F = Object.getPrototypeOf(async () => {}).constructor\nnew F('return 1')",
    ],
    ['function-constructor', 'const G = (function* () {}).constructor\nG(code)'],
    ['function-constructor', 'const run = async () => {}\nnew run.constructor(code)'],
    [
      'function-constructor',
      'const F = Reflect.getPrototypeOf(function () {}).constructor\nF(code)',
    ],
    ['function-constructor', 'const Make = Function\nnew Make(code)'],
    ['node-vm', "import vm from 'node:vm'"],
    ['node-vm', "import { Script } from 'vm'"],
    ['node-vm', "const vm = require('node:vm')"],
    ['node-vm', "const { runInNewContext } = await import('node:vm')"],
    ['node-vm', "export { runInThisContext } from 'node:vm'"],
    ['node-vm', "process.getBuiltinModule('node:vm')"],
    ['node-vm', "const vm = process.getBuiltinModule('vm')"],
    ['node-vm', "module.require('vm')"],
    ['node-vm', "createRequire(import.meta.url)('node:vm')"],
    ['node-vm', "const load = createRequire(import.meta.url)\nload('vm')"],
    ['execute-javascript', "win.webContents.executeJavaScript('document.title')"],
    ['execute-javascript', 'webFrame.executeJavaScriptInIsolatedWorld(1, [{ code }])'],
    ['execute-javascript', 'contents?.executeJavaScript(`run(${JSON.stringify(value)})`)'],
    ['page-evaluate-string', "await page.evaluate('document.title')"],
    ['page-evaluate-string', 'page.evaluate(`window.value = ${value}`)'],
    ['page-evaluate-string', "const EXPRESSION = 'document.title'\npage.evaluate(EXPRESSION)"],
    ['page-evaluate-string', 'inspector.evaluate(IPC_LOG_INSTALL)'],
    ['page-evaluate-string', 'context.evaluate(snapshotExpression())'],
    ['page-evaluate-string', 'context.evaluate(input.expression, input)'],
    ['page-evaluate-string', 'page.addInitScript({ content: source })'],
    ['page-evaluate-string', "page.$eval('#id', 'element => element.textContent')"],
    ['cdp-evaluate-string', "await send('Runtime.evaluate', { expression })"],
    ['cdp-evaluate-string', "debuggee.sendCommand('Runtime.evaluate', { expression: '1' })"],
    ['cdp-evaluate-string', "cdp.send('Page.addScriptToEvaluateOnNewDocument', { source })"],
    [
      'cdp-evaluate-string',
      "cdp.send('Runtime.callFunctionOn', { functionDeclaration: 'function () { return 1 }' })",
    ],
    [
      'cdp-evaluate-string',
      "cdp.send('Runtime.callFunctionOn', { functionDeclaration: `function () { return ${value} }` })",
    ],
    ['timer-string', "setTimeout('tick()', 10)"],
    ['timer-string', 'window.setInterval(`poll(${id})`, 10)'],
    // A timer's first argument is followed through the file's declarations.
    ['timer-string', "const code = 'tick()'\nsetTimeout(code, 1)"],
    ['timer-string', 'const code = `poll(${id})`\nsetInterval(code, 10)'],
    ['timer-string', "let code = 'run(' + id + ')'\nsetTimeout(code)"],
    ['javascript-blob', "new Blob([source], { type: 'text/javascript' })"],
    [
      'javascript-blob',
      "URL.createObjectURL(new Blob([code], { type: 'application/javascript' }))",
    ],
    ['javascript-blob', "new File([code], 'x.js', { type: 'text/javascript;charset=utf-8' })"],
    ['javascript-blob', "const TYPE = 'text/javascript'\nnew Blob([source], { type: TYPE })"],
    [
      'javascript-blob',
      "const MIME = 'application/javascript'\nconst options = { type: MIME }\nnew Blob([source], options)",
    ],
    ['data-url-import', "await import('data:text/javascript,export default 1')"],
    ['data-url-import', 'await import(`data:text/javascript,${code}`)'],
    ['data-url-import', "import value from 'data:text/javascript,export default 1'"],
    ['data-url-import', "require('data:application/javascript,1')"],
    ['data-url-import', "const url = 'data:text/javascript,1'\nawait import(url)"],
  ])('flags %s: %s', (kind, source) => {
    expect(kindsOf(source)).toContain(kind)
  })

  it.each([
    // Names, keys, types and strings are not sinks.
    'const { eval: evaluate } = options',
    'class Rules { eval() { return 1 } }',
    'interface Options { eval: boolean }',
    'options.eval',
    'type Evaluate = typeof eval',
    "const note = 'eval(1) and new Function(code)'",
    'value instanceof Function',
    'const run: Function = () => undefined',
    'new this.constructor(options)',
    "import type { Context } from 'node:vm'",
    "vi.mock('node:vm')",
    "require.resolve('vm')",
    "const name = 'node:vm'",
    // An ambient declaration names eval; it does not read it.
    'declare function eval(source: string): unknown',
    "import vmx from 'vmx'",
    'const executeJavaScript = vi.fn()',
    'expect(executeJavaScript).toHaveBeenCalledWith(source)',
    // A typed function handed to the driver, with its values as arguments, is allowed.
    'page.evaluate(() => document.title)',
    'page.evaluate((id) => find(id), id)',
    'page.evaluate(installProbe, options)',
    "page.$eval('#id', (element) => element.textContent)",
    'page.addInitScript({ path: preloadPath })',
    'service.evaluate(scope, input)',
    "evaluate('1 + 1')",
    "cdp.send('Runtime.callFunctionOn', { functionDeclaration: probe.toString(), arguments: [{ value }] })",
    "cdp.send('Runtime.callFunctionOn', { functionDeclaration: String(probe), objectId })",
    "cdp.send('Runtime.callFunctionOn', { functionDeclaration: `${probe}`, objectId })",
    "if (method === 'Runtime.evaluate') return {}",
    "expect(send).toHaveBeenCalledWith('Runtime.evaluate', {})",
    "cdp.send('Runtime.enable')",
    'setTimeout(() => tick(), 10)',
    'setTimeout(resolve, 10)',
    'const tick = () => 1\nsetTimeout(tick, 1)',
    'const delay = 10\nsetTimeout(resolve, delay)',
    'const C = error.constructor\nnew C(message)',
    "const TYPE = 'application/json'\nnew Blob([json], { type: TYPE })",
    'new Blob([buffer], { type: file.mimeType })',
    "new Blob([json], { type: 'application/json' })",
    'URL.createObjectURL(file)',
    "await import('./module.ts')",
    'await import(pathToFileURL(entry).href)',
    "const icon = 'data:image/png;base64,AAAA'",
    // Source written to a file for another program, or asserted on, is data.
    "await writeFile(entry, 'export function activate() { eval(1) }')",
    "const scripts = { build: 'node -e 0' }",
  ])('passes %s', (source) => {
    expect(kindsOf(source)).toEqual([])
  })

  // The two accepted page-source senders pass only inside their own function and file.
  describe('the accepted page-source senders', () => {
    const preview = 'src/main/adapters/electron/browser-preview'
    const isolatedWorld = `${preview}/browser-preview-isolated-world-script.ts`
    const agentExpression = 'src/main/adapters/browser-preview/browser-preview-agent-expression.ts'
    const runScript = (name: string) =>
      `export async function ${name}(contents, worldId, code) {\n  await contents.executeJavaScriptInIsolatedWorld(worldId, [{ code }])\n}`
    const evaluate = (name: string) =>
      `export function ${name}(send, input) {\n  return send('Runtime.evaluate', { expression: input.expression })\n}`

    it('lets each named function send its source text', () => {
      expect(
        collectCodeFromStringsViolations(
          isolatedWorld,
          runScript('runBrowserPreviewIsolatedWorldScript'),
        ),
      ).toEqual([])
      expect(
        collectCodeFromStringsViolations(
          agentExpression,
          evaluate('evaluateBrowserPreviewAgentExpression'),
        ),
      ).toEqual([])
    })

    it('fails another function in the same file, and the same function elsewhere', () => {
      expect(
        collectCodeFromStringsViolations(isolatedWorld, runScript('runAnything')),
      ).toHaveLength(1)
      expect(
        collectCodeFromStringsViolations(agentExpression, evaluate('evaluateAnything')),
      ).toHaveLength(1)
      expect(
        collectCodeFromStringsViolations(
          `${preview}/other.ts`,
          runScript('runBrowserPreviewIsolatedWorldScript'),
        ),
      ).toHaveLength(1)
    })
  })
})
