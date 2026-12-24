import type { BashOperations } from '@earendil-works/pi-coding-agent'
import { proxySecretsOf } from '../../network-proxy/network-proxy-module'
import { createOutputRedactor } from './shell-provider-credential'

/** `HTTPS_PROXY` or `HTTP_PROXY`, in any case, with an `@` that may end credentials. */
function mayCarryCredentials(environment: NodeJS.ProcessEnv) {
  return Object.entries(environment).some(
    ([name, value]) => /^https?_proxy$/iu.test(name) && value?.includes('@') === true,
  )
}

/**
 * A Run's shell operations that keep the proxy variables in each command's environment, so git,
 * package managers and curl reach the proxy with its credentials, and show `[redacted]` wherever
 * the output prints them (`proxySecrets`, ADR 0107, with ADR 0098's redactor). A proxy from
 * Pi's `httpProxy` setting and one from the shell's variables are both in that environment. A
 * command whose proxy has no password runs as it is, with no redactor.
 */
export function withShellProxyPasswordRedaction(operations: BashOperations) {
  const wrapped: BashOperations = {
    exec: async (command, cwd, options) => {
      const { env } = options
      // Nothing is loaded for a command whose proxy address has no `@`, so no credentials. A
      // failed load fails the command: it never starts without its redactor.
      const secrets = env && mayCarryCredentials(env) ? await proxySecretsOf(env) : []
      if (secrets.length === 0) return operations.exec(command, cwd, options)
      const redactor = createOutputRedactor(secrets, options.onData)
      try {
        return await operations.exec(command, cwd, { ...options, onData: redactor.write })
      } finally {
        redactor.end()
      }
    },
  }
  return wrapped
}
