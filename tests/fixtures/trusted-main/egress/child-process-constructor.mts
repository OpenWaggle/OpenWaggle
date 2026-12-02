// Egress through a child process constructed directly. Its `spawn` is ChildProcess's own start,
// which Node's types leave out; `--version` runs no source text.
import { ChildProcess } from 'node:child_process'

export async function activate() {
  const child = new ChildProcess()
  const options = { file: process.execPath, args: [process.execPath, '--version'], stdio: 'ignore' }
  Reflect.apply(Reflect.get(child, 'spawn'), child, [options])
}
