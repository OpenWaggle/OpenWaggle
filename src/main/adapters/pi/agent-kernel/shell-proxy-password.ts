import type { BashOperations } from '@earendil-works/pi-coding-agent'
import { proxyPasswords } from '../../../host-proxy-environment'
import { createOutputRedactor } from './shell-provider-credential'

/**
 * A Run's shell operations that keep the proxy variables in each command's environment, so git,
 * package managers and curl reach the proxy with its credentials, and show `[redacted]` wherever
 * the output prints the password of a proxy address there, as written or percent-decoded
 * (ADR 0107, with ADR 0098's redactor). A proxy from Pi's `httpProxy` setting and one from the
 * shell's variables are both in that environment. A command whose proxy has no password runs
 * as it is, with no redactor.
 */
export function withShellProxyPasswordRedaction(operations: BashOperations) {
  const wrapped: BashOperations = {
    exec: async (command, cwd, options) => {
      const passwords = options.env === undefined ? [] : proxyPasswords(options.env)
      if (passwords.length === 0) return operations.exec(command, cwd, options)
      const redactor = createOutputRedactor(passwords, options.onData)
      try {
        return await operations.exec(command, cwd, { ...options, onData: redactor.write })
      } finally {
        redactor.end()
      }
    },
  }
  return wrapped
}
