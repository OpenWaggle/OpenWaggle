// Egress through a named import of child_process.exec.
import { exec } from 'node:child_process'

export async function activate() {
  exec('true')
}
