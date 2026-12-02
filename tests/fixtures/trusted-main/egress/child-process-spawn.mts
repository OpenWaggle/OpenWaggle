// Egress through a named import of child_process.spawn; `--version` runs no source text.
import { spawn } from 'node:child_process'

export function activate() {
  spawn(process.execPath, ['--version'])
}
