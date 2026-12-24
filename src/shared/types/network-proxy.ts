/** Where the proxy in use came from: Pi's `httpProxy` setting or the environment (ADR 0107). */
export type NetworkProxySource = 'settings' | 'environment'

/**
 * Settings > Connections > Network proxy. Every address has its user name and password hidden:
 * a saved proxy password never reaches the window.
 */
export interface NetworkProxyState {
  /** Pi's `httpProxy` setting. */
  readonly saved: string | null
  /** `HTTPS_PROXY` or `HTTP_PROXY` from the login shell's environment. */
  readonly environment: string | null
  readonly active: { readonly address: string; readonly source: NetworkProxySource } | null
  /** Why the address that is set is not used; it names the proxy. */
  readonly problem: string | null
}

export type NetworkProxySaveResult =
  | { readonly ok: true; readonly state: NetworkProxyState }
  | {
      readonly ok: false
      readonly error: string
      /** What Settings shows when the address was saved but could not be applied. */
      readonly state?: NetworkProxyState
    }
