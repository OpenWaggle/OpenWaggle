import { Context } from 'effect'

/** Chromium's proxy configuration: fixed rules, or the system's settings. */
export type ShellProxyRules =
  | { readonly mode: 'system' }
  | {
      readonly mode: 'fixed_servers'
      readonly proxyRules: string
      readonly proxyBypassRules: string
    }

/** A sign-in request a proxy or a website sends the shell. */
export interface ShellSignInRequest {
  readonly isProxy: boolean
  readonly host: string
  readonly port: number
}

/** The credentials a proxy's sign-in request is answered with, or null to turn it down. */
export type ShellSignInAnswer = { readonly username: string; readonly password: string } | null

/**
 * The desktop shell's own requests behind the Host's proxy (ADR 0064, ADR 0107): its default
 * session and its updater's. The network proxy module decides the rules and the credentials
 * (`adapters/network-proxy/shell-session-proxy.ts`); the shell only applies them. Electron's is
 * `electron-shell-proxy.ts`.
 */
export interface ShellProxyShape {
  /** Points the shell's sessions, the updater's included, at `rules`. */
  readonly setProxy: (rules: ShellProxyRules) => Promise<void>
  /**
   * Answers each proxy sign-in request the shell's sessions get with `answer`; a website's
   * sign-in stays the shell's own. Called once.
   */
  readonly answerProxySignIn: (answer: (request: ShellSignInRequest) => ShellSignInAnswer) => void
}

export class ShellProxy extends Context.Service<ShellProxy, ShellProxyShape>()(
  '@openwaggle/ShellProxy',
) {}
