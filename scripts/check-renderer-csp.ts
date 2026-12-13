import { existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { builtRendererPageFailures } from './renderer-inline-scripts'

const BUILT_RENDERER_PAGE = 'out/renderer/index.html'
const STARTUP_SCRIPT = 'startup-interface-scale.js'

async function main() {
  const html = await fs.readFile(path.resolve(BUILT_RENDERER_PAGE), 'utf8')
  const failures = builtRendererPageFailures({
    html,
    page: BUILT_RENDERER_PAGE,
    startupScript: STARTUP_SCRIPT,
    startupScriptWritten: existsSync(
      path.resolve(path.dirname(BUILT_RENDERER_PAGE), STARTUP_SCRIPT),
    ),
  })
  if (failures.length > 0) throw new Error(failures.join('\n'))
  process.stdout.write(`${BUILT_RENDERER_PAGE}: no inline script, and it loads ${STARTUP_SCRIPT}\n`)
}

void main().catch((error: unknown) => {
  console.error(error)
  process.exitCode = 1
})
