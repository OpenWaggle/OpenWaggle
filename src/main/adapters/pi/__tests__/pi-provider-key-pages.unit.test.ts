import { describe, expect, it } from 'vitest'
import { piProviderApiKeyPage } from '../pi-provider-key-pages'

describe('piProviderApiKeyPage', () => {
  it('links the providers people most often have keys for to the page that makes them', () => {
    expect(piProviderApiKeyPage('anthropic')).toBe('https://console.anthropic.com/settings/keys')
    expect(piProviderApiKeyPage('openai')).toBe('https://platform.openai.com/api-keys')
  })

  it.each(['my-proxy', 'constructor', 'toString'])('has no link for %s', (provider) => {
    expect(piProviderApiKeyPage(provider)).toBeUndefined()
  })
})
