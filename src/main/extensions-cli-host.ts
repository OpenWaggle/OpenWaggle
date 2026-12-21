import { LOCAL_SESSION_CURRENT_REVISION } from '@shared/types/local-session-protocol'
import { executeHostUi } from './application/configured-host-ui-client'
import type { ExtensionsCliHost } from './extensions-cli'
import { createLocalSessionCliClientInput } from './local-session-cli-client'
import type { ParsedArguments } from './mcp-cli-arguments'

/** Extension installs run as the local machine user; named profiles cannot install extensions. */
const NO_PROFILE_ARGUMENTS: ParsedArguments = {
  positionals: [],
  passthrough: [],
  options: new Map(),
}

/** Reaches the Session Host (starting it on first use) for `openwaggle extensions`. */
export function createExtensionsCliHost() {
  let client: ReturnType<typeof createLocalSessionCliClientInput> | undefined
  return {
    invoke: async (channel, ...args) => {
      client ??= createLocalSessionCliClientInput(NO_PROFILE_ARGUMENTS, {
        supportedRevisions: [LOCAL_SESSION_CURRENT_REVISION],
      })
      return executeHostUi({ client: await client, channel, args })
    },
  } satisfies ExtensionsCliHost
}
