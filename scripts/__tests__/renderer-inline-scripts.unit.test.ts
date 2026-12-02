import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { builtRendererPageFailures, inlineScriptCount } from '../renderer-inline-scripts'

const SOURCE_PAGE = readFileSync(path.resolve(__dirname, '../../src/renderer/index.html'), 'utf8')
const STARTUP_SCRIPT = 'startup-interface-scale.js'

/** What electron-vite writes: the entry becomes a bundled module script with a hashed name. */
function builtPage(head = `<script src="./${STARTUP_SCRIPT}"></script>`) {
  return [
    '<!doctype html><html><head>',
    head,
    '<script type="module" crossorigin src="./assets/index-abc123.js"></script>',
    '</head><body></body></html>',
  ].join('')
}

function failuresOf(html: string, startupScriptWritten = true) {
  return builtRendererPageFailures({
    html,
    page: 'out/renderer/index.html',
    startupScript: STARTUP_SCRIPT,
    startupScriptWritten,
  })
}

describe('the built renderer page against its CSP', () => {
  it('holds no inline script in the source page', () => {
    expect(inlineScriptCount(SOURCE_PAGE)).toBe(0)
  })

  it('accepts a build that loads the startup script it wrote, by path', () => {
    expect(failuresOf(builtPage())).toEqual([])
  })

  it('fails a build that inlines a script, which the CSP would block', () => {
    expect(
      failuresOf(builtPage(`<script src="./${STARTUP_SCRIPT}"></script><script>1</script>`)),
    ).toEqual(['out/renderer/index.html has 1 inline scripts; the CSP allows none.'])
  })

  it('fails a build that drops the startup script or does not write it', () => {
    expect(failuresOf(builtPage(''))).toEqual([
      `out/renderer/index.html does not load ./${STARTUP_SCRIPT} with a <script src>.`,
    ])
    expect(failuresOf(builtPage(), false)).toEqual([
      `The build did not write ${STARTUP_SCRIPT} beside out/renderer/index.html.`,
    ])
  })
})
