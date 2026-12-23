import type { BashOperations } from '@earendil-works/pi-coding-agent'
import * as Redacted from 'effect/Redacted'
import { createLogger } from '../../../logger'
import type { RunShellCredential } from '../../../services/source-control/run-shell-provider-credential'

const logger = createLogger('pi-shell-credential')

/** What a command's output shows in place of a value OpenWaggle put in its environment. */
export const REDACTED_OUTPUT = '[redacted]'
const REDACTED_BYTES = Buffer.from(REDACTED_OUTPUT)

interface Match {
  readonly index: number
  readonly length: number
}

function earliestMatch(buffer: Buffer, from: number, secrets: readonly Buffer[]) {
  let found: Match | null = null
  for (const secret of secrets) {
    const index = buffer.indexOf(secret, from)
    if (index !== -1 && (found === null || index < found.index)) {
      found = { index, length: secret.length }
    }
  }
  return found
}

/** How many bytes at the end of `buffer` could start a secret the next chunk completes. */
function possibleSecretStart(buffer: Buffer, secrets: readonly Buffer[]) {
  let held = 0
  for (const secret of secrets) {
    for (let length = Math.min(buffer.length, secret.length - 1); length > held; length -= 1) {
      if (buffer.subarray(buffer.length - length).equals(secret.subarray(0, length))) {
        held = length
        break
      }
    }
  }
  return held
}

/**
 * A command output stream with each of `secrets` replaced by {@link REDACTED_OUTPUT}, including a
 * secret split across chunks: the bytes that could start one wait for the next chunk, or for
 * `end`. Any other output passes unchanged.
 */
export function createOutputRedactor(secrets: readonly string[], emit: (chunk: Buffer) => void) {
  const needles = secrets.filter((secret) => secret.length > 0).map((secret) => Buffer.from(secret))
  let pending = Buffer.alloc(0)
  let ended = false

  function drain() {
    const parts: Buffer[] = []
    let start = 0
    let match = earliestMatch(pending, start, needles)
    while (match !== null) {
      parts.push(pending.subarray(start, match.index), REDACTED_BYTES)
      start = match.index + match.length
      match = earliestMatch(pending, start, needles)
    }
    const rest = pending.subarray(start)
    const held = ended ? 0 : possibleSecretStart(rest, needles)
    parts.push(rest.subarray(0, rest.length - held))
    pending = Buffer.from(rest.subarray(rest.length - held))
    const output = Buffer.concat(parts)
    if (output.length > 0) emit(output)
  }

  return {
    write: (chunk: Buffer) => {
      pending = Buffer.concat([pending, chunk])
      drain()
    },
    /** Sends what was held back; output that arrives later is redacted and sent at once. */
    end: () => {
      ended = true
      drain()
    },
  }
}

async function shellVariables(credentialFor: RunShellCredential, env: NodeJS.ProcessEnv) {
  try {
    return await credentialFor(env)
  } catch (error) {
    logger.warn("Could not give a Run's shell command its provider credential", {
      error: error instanceof Error ? error.name : 'unknown',
    })
    return []
  }
}

/**
 * A Run's shell operations that give each command the Provider credential OpenWaggle uses for the
 * Session's repository (ADR 0098: the agent acts as the same account), resolved for that command,
 * and show {@link REDACTED_OUTPUT} wherever its output prints the value. The output reaches Pi
 * redacted, so neither the result, its saved full output, the transcript nor the model sees it.
 */
export function withShellProviderCredential(
  operations: BashOperations,
  credentialFor: RunShellCredential,
) {
  const wrapped: BashOperations = {
    exec: async (command, cwd, options) => {
      // Pi always passes the command's environment; without it the shell's own is unknown.
      if (options.env === undefined) return operations.exec(command, cwd, options)
      const variables = await shellVariables(credentialFor, options.env)
      if (variables.length === 0) return operations.exec(command, cwd, options)
      const env = { ...options.env }
      for (const variable of variables) env[variable.name] = Redacted.value(variable.value)
      const redactor = createOutputRedactor(
        variables.map((variable) => Redacted.value(variable.value)),
        options.onData,
      )
      try {
        return await operations.exec(command, cwd, { ...options, env, onData: redactor.write })
      } finally {
        // Before Pi reads the output, which it does once exec settles, a timeout and an abort too.
        redactor.end()
      }
    },
  }
  return wrapped
}
