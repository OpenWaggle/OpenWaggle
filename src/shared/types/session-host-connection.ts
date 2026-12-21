/**
 * Whether the window can reach its Session Host. `unreachable` holds from the moment it lost it
 * (`since`, the main process's clock), until the Host answers again; the renderer shows a banner
 * once that has lasted a few seconds.
 */
export type SessionHostConnectionState =
  | { readonly status: 'connected' }
  | { readonly status: 'unreachable'; readonly since: number }
