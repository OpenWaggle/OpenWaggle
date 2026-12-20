import { afterEach, describe, expect, it, vi } from 'vitest'
import { piProviderSignsInWithSubscription, setPiProviderApiKey } from '../pi-provider-api-key'
import { createTempProject, fs, path } from './pi-provider-catalog.test-utils'

async function useAgentDirectory() {
  const root = await createTempProject()
  vi.stubEnv('PI_CODING_AGENT_DIR', path.join(root, 'pi-agent'))
  return path.join(root, 'pi-agent', 'auth.json')
}

afterEach(() => {
  vi.unstubAllEnvs()
})

/*
 * QA round 4: a key saved or cleared while the Session Host drained reached auth.json, but the
 * window's row kept its old state, because the catalog read that would show it is refused while
 * the Host drains. The write now answers with the provider's state, so the row can show it.
 */
describe('setPiProviderApiKey', () => {
  it('answers with the stored key once it saves one', async () => {
    const authPath = await useAgentDirectory()
    vi.stubEnv('GROQ_API_KEY', '')

    const state = await setPiProviderApiKey('groq', ' gsk-test ')

    expect(state).toEqual({
      configured: true,
      source: 'api-key',
      apiKeyConfigured: true,
      apiKeySource: 'api-key',
      oauthConnected: false,
    })
    expect(JSON.parse(await fs.readFile(authPath, 'utf8'))).toMatchObject({
      groq: { type: 'api_key', key: 'gsk-test' },
    })
  })

  it('answers with no key once it clears the only one', async () => {
    await useAgentDirectory()
    vi.stubEnv('DEEPSEEK_API_KEY', '')
    await setPiProviderApiKey('deepseek', 'sk-deepseek')

    const state = await setPiProviderApiKey('deepseek', '')

    expect(state).toEqual({
      configured: false,
      source: 'none',
      apiKeyConfigured: false,
      apiKeySource: 'none',
      oauthConnected: false,
    })
  })

  it('answers with the environment key that still signs in once it clears the stored one', async () => {
    await useAgentDirectory()
    vi.stubEnv('DEEPSEEK_API_KEY', 'sk-from-environment')
    await setPiProviderApiKey('deepseek', 'sk-deepseek')

    const state = await setPiProviderApiKey('deepseek', '')

    expect(state).toEqual({
      configured: true,
      source: 'environment-or-custom',
      apiKeyConfigured: true,
      apiKeySource: 'environment-or-custom',
      oauthConnected: false,
    })
  })
})

describe('piProviderSignsInWithSubscription', () => {
  const runtime = {
    listCredentials: async () =>
      [
        { providerId: 'openai', type: 'oauth' },
        { providerId: 'anthropic', type: 'api_key' },
      ] as const,
  }

  it('is true only for a provider whose stored credential is a sign-in', async () => {
    expect(await piProviderSignsInWithSubscription(runtime, 'openai')).toBe(true)
    expect(await piProviderSignsInWithSubscription(runtime, 'anthropic')).toBe(false)
    expect(await piProviderSignsInWithSubscription(runtime, 'groq')).toBe(false)
  })
})
