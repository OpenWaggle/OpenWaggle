import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import { onTestFinished } from 'vitest'

/** A process that has exited: its id names no process now. */
export async function deadProcessId() {
  const child = spawn('/bin/sh', ['-c', 'exit 0'], { stdio: 'ignore' })
  await new Promise((resolve) => child.once('exit', resolve))
  if (child.pid === undefined) throw new Error('the child has no pid')
  return child.pid
}

/** A process alive until the test ends. */
export async function liveProcessId() {
  const child = spawn('/bin/sh', ['-c', 'sleep 30'], { stdio: 'ignore' })
  await new Promise((resolve) => child.once('spawn', resolve))
  onTestFinished(() => {
    child.kill('SIGKILL')
  })
  if (child.pid === undefined) throw new Error('the child has no pid')
  return child.pid
}

/** This process's pid namespace as the holder records it: the Linux link, `-` elsewhere. */
export async function pidNamespace() {
  return process.platform === 'linux' ? fs.readlink('/proc/self/ns/pid') : '-'
}

/** The intent a contender writes before it tries `target`'s lock, from this host. */
export async function intentOf(target: string, pid: number, token: string) {
  const place = [os.hostname(), await pidNamespace()].map((field) => encodeURIComponent(field))
  const file = `${target}.lock.intent-${token}`
  await fs.writeFile(file, `${[String(pid), ...place, token].join(' ')}\n`)
  return file
}
