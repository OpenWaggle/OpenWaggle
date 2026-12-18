import { describe, expect, it } from 'vitest'
import { GeminiIcon, getProviderIcon } from '@/features/providers/components'
import { getProviderMeta } from '../meta'

describe('getProviderMeta', () => {
  it("gives Pi's Google AI Ultra plan the Gemini icon and colour of the other Google sign-ins", () => {
    for (const provider of ['google', 'google-gemini-cli', 'google-ai-ultra']) {
      expect(getProviderMeta(provider)).toEqual({
        icon: GeminiIcon,
        iconClassName: 'text-info-text',
      })
    }
  })

  it('gives a provider without its own entry its icon in the tertiary text colour', () => {
    expect(getProviderMeta('acme-gateway')).toEqual({
      icon: getProviderIcon('acme-gateway'),
      iconClassName: 'text-text-tertiary',
    })
  })
})
