// A launcher in front of the stub MCP server, as `npx` or a wrapper script is. Its arguments are
// the mode and the server's scenario (McpStdioLauncherMode in
// src/main/test-support/script-fixtures.ts says what each mode does).
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import type { McpStdioLauncherMode } from '../../../src/main/test-support/script-fixtures.ts'

const KEEP_ALIVE_MS = 1000
const POLL_MS = 20

const MODES: Record<McpStdioLauncherMode, () => void> = {
  wait: () => {
    const child = spawn(process.execPath, serverArgs(), { stdio: 'inherit' })
    child.on('exit', (code) => process.exit(code ?? 0))
    setInterval(() => undefined, KEEP_ALIVE_MS)
  },
  exit: () => {
    spawn(process.execPath, serverArgs(), { stdio: 'inherit' })
    process.exit(0)
  },
  detach: () => {
    spawn(process.execPath, serverArgs(), { stdio: 'ignore' })
    const starts = process.env.MCP_FIXTURE_STARTS ?? ''
    setInterval(() => {
      if (existsSync(starts)) process.exit(0)
    }, POLL_MS)
  },
}

function serverArgs() {
  return [path.join(import.meta.dirname, 'server.mts'), process.argv[3] ?? '']
}

function isMode(value: string | undefined): value is McpStdioLauncherMode {
  return value !== undefined && Object.hasOwn(MODES, value)
}

const mode = process.argv[2]
if (!isMode(mode)) throw new Error(`Unknown MCP stdio launcher mode: ${String(mode)}`)
MODES[mode]()
