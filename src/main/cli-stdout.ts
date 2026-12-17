import { isTerminalDescriptor, syncWritable } from './adapters/terminal-io/terminal-io'
import { parseCliOutputFd, writeAllToFd, writeWritableChunk } from './boot/cli-output-writer'
import { env } from './env'

export { writeWritableChunk } from './boot/cli-output-writer'

function routedOutputFd() {
  return parseCliOutputFd(env.OPENWAGGLE_CLI_OUTPUT_FD)
}

/** Whether application CLI output reaches a terminal, including through the Linux shim's fd. */
export function cliStdoutIsTerminal() {
  return isTerminalDescriptor(routedOutputFd() ?? process.stdout.fd)
}

/** Keep application CLI bytes separate from Linux Electron startup stdout. */
export function writeCliStdout(value: string) {
  const fd = routedOutputFd()
  if (fd === null) return writeWritableChunk(process.stdout, value)
  writeAllToFd(fd, value)
  return Promise.resolve()
}

/** A protocol-safe Writable for MCP stdio when the Linux shim isolates Electron stdout. */
export function routedCliStdoutStream() {
  const fd = routedOutputFd()
  if (fd === null) return null
  return syncWritable((chunk) => writeAllToFd(fd, chunk))
}
