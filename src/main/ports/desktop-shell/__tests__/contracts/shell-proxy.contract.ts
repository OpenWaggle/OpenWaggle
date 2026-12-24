import { expect } from 'vitest'
import { definePortContract } from './port-contract'
import type { ShellProxyShape, ShellSignInRequest } from '../../shell-proxy'

export interface ShellProxyContractHarness {
  readonly subject: ShellProxyShape
  /** The rules the shell's own requests and its updater's go out with now. */
  readonly rulesInUse: () => { readonly app: unknown; readonly updater: unknown }
  /**
   * Sends the shell a sign-in request as a proxy or a website would: whether OpenWaggle took it
   * from the shell, and the credentials it was answered with (none to turn it down).
   */
  readonly askSignIn: (request: ShellSignInRequest) => {
    readonly taken: boolean
    readonly credentials: readonly string[]
  }
}

const RULES = {
  mode: 'fixed_servers',
  proxyRules: 'http=http://proxy.example:3128;https=http://proxy.example:3128',
  proxyBypassRules: 'localhost,*.localhost',
} as const
const PROXY = { isProxy: true, host: 'proxy.example', port: 3128 }

export const shellProxyContract = definePortContract<ShellProxyContractHarness>('ShellProxy', {
  "points the shell's requests and its updater's at the rules, and back at the system's": async ({
    subject,
    rulesInUse,
  }) => {
    await subject.setProxy(RULES)
    expect(rulesInUse()).toEqual({ app: RULES, updater: RULES })
    await subject.setProxy({ mode: 'system' })
    expect(rulesInUse()).toEqual({ app: { mode: 'system' }, updater: { mode: 'system' } })
  },

  "answers a proxy's sign-in with the credentials given, or turns it down": ({
    subject,
    askSignIn,
  }) => {
    subject.answerProxySignIn((request) =>
      request.host === 'proxy.example' ? { username: 'ana', password: 'pa ss' } : null,
    )
    expect(askSignIn(PROXY)).toEqual({ taken: true, credentials: ['ana', 'pa ss'] })
    expect(askSignIn({ ...PROXY, host: 'evil.example' })).toEqual({ taken: true, credentials: [] })
  },

  "leaves a website's sign-in to the shell, unasked": ({ subject, askSignIn }) => {
    const asked: ShellSignInRequest[] = []
    subject.answerProxySignIn((request) => {
      asked.push(request)
      return null
    })
    expect(askSignIn({ isProxy: false, host: 'site.example', port: 443 })).toEqual({
      taken: false,
      credentials: [],
    })
    expect(asked).toEqual([])
  },
})
