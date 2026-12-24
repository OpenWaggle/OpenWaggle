import type { BashOperations } from '@earendil-works/pi-coding-agent'
import { proxySecretsOf } from '../../network-proxy/network-proxy-module'
import { createOutputRedactor } from './shell-provider-credential'

/**
 * The variables whose proxy address a command may print or send with credentials, in any case
 * (Windows has no case): curl's and git's, and npm's. This one list decides whether the network
 * proxy module loads and which addresses it reads.
 */
const ADDRESS_VARIABLE = /^(?:https?_proxy|all_proxy|npm_config_(?:https_)?proxy)$/iu

/** The proxy addresses in `environment` with an `@` that may end credentials. */
function addressesWithCredentials(environment: NodeJS.ProcessEnv) {
  return Object.entries(environment).flatMap(([name, value]) =>
    ADDRESS_VARIABLE.test(name) && value?.includes('@') === true ? [value] : [],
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
      const addresses = env ? addressesWithCredentials(env) : []
      const secrets = addresses.length > 0 ? await proxySecretsOf(addresses) : []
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
