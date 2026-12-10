import { hostHandle } from './typed-ipc'

/**
 * Provider sign-in and API keys, relayed to the Session Host (ADR 0079): it runs each sign-in,
 * writes Pi's credentials, and sends the statuses this window shows on `auth:oauth-status`. A
 * sign-in page it wants opened arrives as a client request (`session-host-sessionless-relay.ts`).
 */
export function registerAuthHandlers() {
  hostHandle('auth:start-oauth')
  hostHandle('auth:submit-code')
  hostHandle('auth:cancel-oauth')
  hostHandle('auth:set-api-key')
  hostHandle('auth:disconnect')
  hostHandle('auth:get-account-info')
  hostHandle('auth:get-account-infos')
}
