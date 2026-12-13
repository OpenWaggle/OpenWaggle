import { describe, expect, it } from 'vitest'
import { collectCodeFromStringsViolations } from '../standards/code-from-strings'

function kindsOf(source: string) {
  return collectCodeFromStringsViolations('src/main/page.ts', source).map(
    (violation) => /^\[([a-z-]+)\]/u.exec(violation.message)?.[1],
  )
}

describe('no code run from strings: page functions and CDP', () => {
  it.each([
    // node:inspector's Session.post, and a domain method called on the client.
    "session.post('Runtime.evaluate', { expression })",
    "inspector.post('Runtime.compileScript', { expression, sourceURL, persistScript: false })",
    'client.Runtime.evaluate({ expression })',
    "await cdp.Runtime.compileScript({ expression: '1', sourceURL: 'x', persistScript: false })",
    "const { Runtime } = client\nawait Runtime.evaluate({ expression: 'document.title' })",
    'client.Page.addScriptToEvaluateOnNewDocument({ source })',
    "client.Runtime.callFunctionOn({ functionDeclaration: 'function () { return 1 }' })",
  ])('flags CDP source text: %s', (source) => {
    expect(kindsOf(source)).toContain('cdp-evaluate-string')
  })

  it.each([
    "session.post('Profiler.enable')",
    "http.post('/runtime', { expression })",
    'client.Runtime.enable()',
    'expect(client.Runtime.evaluate).toHaveBeenCalled()',
    'client.Runtime.callFunctionOn({ functionDeclaration: probe.toString(), objectId })',
    'calculator.evaluate({ expression })',
  ])('passes CDP calls that send no source text: %s', (source) => {
    expect(kindsOf(source)).toEqual([])
  })

  it.each([
    "(await app.firstWindow()).evaluate('document.title')",
    "this.page.evaluate('document.title')",
    'frame.evaluate(EXPRESSION)',
    'getPage().evaluate(snapshotScript)',
    "helper.waitForFunction('window.ready')",
    "anything.addScriptTag({ content: 'window.x = 1' })",
    // A name the file declares as a value is still followed.
    "const readStatusCode = 'document.readyState'\npage.evaluate(readStatusCode)",
  ])('flags a page function given as text: %s', (source) => {
    expect(kindsOf(source)).toContain('page-evaluate-string')
  })

  it.each([
    // A function the file declares, whatever its name, is a typed function.
    'function installPageScript(options) {}\npage.evaluate(installPageScript, options)',
    'function readStatusCode() { return document.readyState }\npage.evaluate(readStatusCode)',
    'const readStatusCode = () => document.readyState\npage.evaluate(readStatusCode)',
    'const pageScript = function () { return 1 }\npage.evaluate(pageScript)',
    'declare function snapshotScript(): void\npage.evaluate(snapshotScript)',
    // evaluate and addInitScript on other libraries are not page functions.
    'jsonata(x).evaluate(input.expression)',
    'parser.evaluate(EXPRESSION)',
    "expression.evaluate('1 + 1')",
    'rules.addInitScript({ content })',
  ])('passes a typed function, or another library: %s', (source) => {
    expect(kindsOf(source)).toEqual([])
  })
})
