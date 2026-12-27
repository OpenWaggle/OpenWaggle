import { runGit } from '../../adapters/git/run-git'

/*
 * The repository's own TLS and routing config (ADR 0109): a key there can send a command's
 * request, and the token it presents, to a server a Run's agent runs. `git-token-fetch.ts` reads
 * it before a fetch or `ls-remote` that presents a host token, and `pushRoutingRefusal` before such
 * a push. It is in the pull request tools' module with them, so none of it loads at startup.
 *
 * Every repository-scope `http.*` key counts, the `http.<url>.*` form too, but for a few that
 * neither route the request nor change what is trusted or sent, only how much and how fast:
 * `postBuffer`, `version`, `lowSpeedLimit`, `lowSpeedTime`, `maxRequests` and `minSessions`. A
 * local `http.postBuffer` is common, and refusing it would stop a push that does nothing unsafe.
 */

/** `git config --show-scope -z --list` gives each entry as a scope field, then a key and value. */
const FIELDS_PER_ENTRY = 2

/** Scopes whose config the repository's folder holds, and so a Run's agent can write. */
const REPOSITORY_SCOPES: ReadonlySet<string> = new Set(['local', 'worktree'])

/** `http.*` variables, lower case as Git lists them, that route nothing and trust nothing more. */
const HARMLESS_HTTP: ReadonlySet<string> = new Set([
  'postbuffer',
  'version',
  'lowspeedlimit',
  'lowspeedtime',
  'maxrequests',
  'minsessions',
])

/** Whether `key` is an `http.*` key that routes the request or changes what is trusted or sent. */
function routesHttp(key: string) {
  return key.startsWith('http.') && !HARMLESS_HTTP.has(key.slice(key.lastIndexOf('.') + 1))
}

/** The longest key a sentence shows: an `http.<url>.*` key's address can be any length. */
const MAX_KEY_SHOWN = 120

export type RoutingConfig =
  | { readonly kind: 'none' }
  | { readonly kind: 'set'; readonly key: string }
  | { readonly kind: 'unreadable' }

const NONE: RoutingConfig = { kind: 'none' }
const UNREADABLE: RoutingConfig = { kind: 'unreadable' }

/**
 * The first key of the repository's own config that routes the request or changes the TLS trust:
 * an `http.*` key (the `http.<url>.*` form too) but the harmless few, or the remote's `proxy` and
 * `proxyAuthMethod`. A
 * config Git cannot read answers `unreadable`, so nothing is presented on a guess.
 */
export async function routingSetting(projectPath: string, remoteName: string) {
  const listed = await runGit(projectPath, ['config', '--show-scope', '-z', '--list', '--includes'])
  if (listed.code !== 0) return UNREADABLE
  const fields = listed.stdout.split('\0')
  const remoteProxy = `remote.${remoteName}.proxy`
  for (let index = 0; index + 1 < fields.length; index += FIELDS_PER_ENTRY) {
    const scope = fields[index] ?? ''
    const key = (fields[index + 1] ?? '').split('\n')[0] ?? ''
    if (REPOSITORY_SCOPES.has(scope) && (routesHttp(key) || key.startsWith(remoteProxy))) {
      const found: RoutingConfig = { kind: 'set', key }
      return found
    }
  }
  return NONE
}

function shownKey(key: string) {
  return key.length > MAX_KEY_SHOWN ? `${key.slice(0, MAX_KEY_SHOWN)}…` : key
}

/** What the person reads when the command does not run, or null when it may. */
export function routingRefusal(
  found: RoutingConfig,
  host: string,
  action: 'fetch from' | 'push to',
) {
  if (found.kind === 'none') return null
  if (found.kind === 'unreadable') {
    return `OpenWaggle did not ${action} ${host}, because Git could not read this repository's Git config to check it for settings that could send OpenWaggle's token to another server. Fix the config (\`git config --list\` shows what Git says about it), then try again.`
  }
  return `OpenWaggle did not ${action} ${host}, because this repository sets ${shownKey(found.key)} in its own Git config, which could send OpenWaggle's token for ${host} to another server. Remove that setting, or move it to your global Git config, then try again.`
}
