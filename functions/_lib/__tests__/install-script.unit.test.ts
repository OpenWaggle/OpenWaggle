import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RAW_INSTALL_SCRIPT_URL } from '../../../website/src/lib/install-command'
import { onRequest as onInstallShRequest } from '../../install.sh'
import { onRequest as onInstallRequest } from '../../install'
import {
  handleInstallScriptRequest,
  installScriptClient,
  installScriptRef,
} from '../install-script'
import {
  backgroundTasks,
  BROWSER_USER_AGENT,
  CLIENT_ADDRESS,
  environment,
  NOW,
  PERSONLESS,
  POSTHOG_KEY,
  postHogBatch,
  testDependencies,
} from './test-support'

afterEach(() => {
  vi.restoreAllMocks()
})

const CURL_USER_AGENT = 'curl/8.7.1'

function installRequest(
  path: string,
  init: { readonly method?: string; readonly userAgent?: string; readonly cf?: unknown } = {},
) {
  const { method = 'GET', userAgent = CURL_USER_AGENT } = init
  const cf = 'cf' in init ? init.cf : { country: 'FR' }
  const request = new Request(`https://openwaggle.ai${path}`, {
    method,
    headers: { 'User-Agent': userAgent, 'CF-Connecting-IP': CLIENT_ADDRESS },
  })
  return Object.assign(request, { cf })
}

async function fetchInstall(
  request: Request,
  overrides: { readonly env?: object; readonly respond?: () => Response | Promise<Response> } = {},
) {
  const test = testDependencies(overrides.respond)
  const background = backgroundTasks()
  const env = overrides.env ?? environment()
  const response = handleInstallScriptRequest(request, env, background.tasks, test.dependencies)
  await background.settle()
  const logged: unknown[] = test.lines.map((line) => JSON.parse(line))
  return { ...test, response, logged }
}

function expectRedirect(response: Response) {
  expect(response.status).toBe(302)
  expect(response.headers.get('Location')).toBe(RAW_INSTALL_SCRIPT_URL)
  expect(response.headers.get('Cache-Control')).toBe('no-store')
}

describe('the install script shortcut', () => {
  it.each([
    '/install',
    '/install/',
    '/install.sh',
    '/install?ref=hn',
    '/install/?ref=HN&utm_source=x',
    '/install.sh?ref=not%20a%20tag',
  ])('answers %s with the same 302 to the raw script, without the query string', async (path) => {
    const { response } = await fetchInstall(installRequest(path))

    expectRedirect(response)
    expect(await response.text()).toBe('')
  })

  it.each(['HEAD', 'POST', 'PUT', 'DELETE', 'OPTIONS'])(
    'redirects a %s request as the old _redirects rule did, without counting it',
    async (method) => {
      const { response, requests, logged } = await fetchInstall(
        installRequest('/install?ref=hn', { method }),
      )

      expectRedirect(response)
      expect(requests).toEqual([])
      expect(logged).toEqual([{ path: '/install', outcome: 'skipped', status: 302, latency_ms: 0 }])
    },
  )

  it('counts a GET as one personless event, without the address or User-Agent', async () => {
    const { requests, logged } = await fetchInstall(installRequest('/install.sh?ref=HN'))

    expect(requests).toHaveLength(1)
    expect(requests[0]?.url).toBe('https://eu.i.posthog.com/batch/')
    const batch = postHogBatch(requests[0])
    expect(batch).toEqual({
      apiKey: POSTHOG_KEY,
      events: [
        {
          event: 'install_script.fetch',
          timestamp: new Date(NOW).toISOString(),
          properties: { ...PERSONLESS, ref: 'hn', country: 'FR', client: 'curl' },
        },
      ],
    })
    const body = JSON.stringify(postHogBatch(requests[0]))
    expect(body).not.toContain(CLIENT_ADDRESS)
    expect(body).not.toContain(CURL_USER_AGENT)
    expect(logged).toEqual([{ path: '/install', outcome: 'accepted', status: 302, latency_ms: 0 }])
  })

  it('leaves ref out without ?ref= and sends XX without Cloudflare country data', async () => {
    const { requests } = await fetchInstall(
      installRequest('/install', { userAgent: 'Wget/1.21.4', cf: undefined }),
    )

    expect(postHogBatch(requests[0]).events[0].properties).toEqual({
      ...PERSONLESS,
      country: 'XX',
      client: 'wget',
    })
  })

  it.each([
    ['Googlebot/2.1 (+http://www.google.com/bot.html)'],
    ['Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)'],
    ['Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)'],
    ['facebookexternalhit/1.1'],
    ['Mozilla/5.0 (X11; Linux x86_64) HeadlessChrome/120.0.0.0 Safari/537.36'],
  ])('does not count the crawler %s', async (userAgent) => {
    const { response, requests, logged } = await fetchInstall(
      installRequest('/install', { userAgent }),
    )

    expectRedirect(response)
    expect(requests).toEqual([])
    expect(logged).toEqual([{ path: '/install', outcome: 'skipped', status: 302, latency_ms: 0 }])
  })

  it.each([
    ['an error status', () => new Response('nope', { status: 500 })],
    ['a network failure', () => Promise.reject(new Error('connection reset'))],
  ])('still redirects when PostHog answers with %s, and logs the failure', async (_, respond) => {
    const { response, requests, logged } = await fetchInstall(installRequest('/install?ref=hn'), {
      respond,
    })

    expectRedirect(response)
    expect(requests).toHaveLength(1)
    expect(logged).toEqual([
      { path: '/install', outcome: 'forward_failed', status: 302, latency_ms: 0 },
    ])
  })

  it('still redirects when counting throws, and logs and reports the error', async () => {
    const request = fromPartial<Request>({
      method: 'GET',
      url: 'not a url',
      headers: new Headers({ 'User-Agent': CURL_USER_AGENT }),
    })
    const { response, requests, logged } = await fetchInstall(request, {
      env: environment({ SENTRY_DSN: 'https://publickey@o42.ingest.de.sentry.io/4507' }),
    })

    expectRedirect(response)
    expect(logged).toEqual([{ path: '/install', outcome: 'error', status: 302, latency_ms: 0 }])
    expect(requests.map(({ url }) => new URL(url).hostname)).toEqual(['o42.ingest.de.sentry.io'])
  })

  it('returns the redirect before PostHog answers', async () => {
    let answer: (response: Response) => void = () => undefined
    const pending = new Promise<Response>((resolve) => {
      answer = resolve
    })
    const test = testDependencies(() => pending)
    const background = backgroundTasks()

    const response = handleInstallScriptRequest(
      installRequest('/install'),
      environment(),
      background.tasks,
      test.dependencies,
    )

    expectRedirect(response)
    expect(test.lines).toEqual([])
    answer(new Response('{"status":1}'))
    await background.settle()
    expect(test.lines).toHaveLength(1)
  })

  it.each([
    ['without POSTHOG_PROJECT_KEY', {}],
    [
      'with a POSTHOG_HOST outside the EU',
      environment({ POSTHOG_HOST: 'https://us.i.posthog.com' }),
    ],
  ])('redirects %s and sends nothing', async (_, env) => {
    const { response, requests, logged } = await fetchInstall(installRequest('/install'), { env })

    expectRedirect(response)
    expect(requests).toEqual([])
    expect(logged).toEqual([{ path: '/install', outcome: 'skipped', status: 302, latency_ms: 0 }])
  })

  it.each([onInstallRequest, onInstallShRequest])(
    'adapts the Pages context with the runtime dependencies (%#)',
    async (onRequest) => {
      const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
      const fetch = vi.spyOn(globalThis, 'fetch')
      const background = backgroundTasks()

      const response = onRequest({
        request: installRequest('/install', { userAgent: BROWSER_USER_AGENT }),
        env: {},
        ...background.tasks,
      })
      await background.settle()

      expectRedirect(response)
      expect(fetch).not.toHaveBeenCalled()
      expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toMatchObject({
        path: '/install',
        outcome: 'skipped',
      })
    },
  )
})

describe('installScriptRef', () => {
  it.each([
    ['', undefined],
    ['?utm_source=hn', undefined],
    ['?ref=hn', 'hn'],
    ['?ref=HN', 'hn'],
    ['?ref=show-hn-2026', 'show-hn-2026'],
    ['?ref=0', '0'],
    [`?ref=${'a'.repeat(32)}`, 'a'.repeat(32)],
    [`?ref=${'a'.repeat(33)}`, '(invalid)'],
    ['?ref=', '(invalid)'],
    ['?ref=-hn', '(invalid)'],
    ['?ref=hn_news', '(invalid)'],
    ['?ref=hn%20news', '(invalid)'],
    ['?ref=caf%C3%A9', '(invalid)'],
    ['?ref=user@example.com', '(invalid)'],
    ['?ref=hn&ref=reddit', 'hn'],
  ])('reads %j as %j', (search, expected) => {
    expect(installScriptRef(new URL(`https://openwaggle.ai/install${search}`))).toBe(expected)
  })
})

describe('installScriptClient', () => {
  it.each([
    ['curl/8.7.1', 'curl'],
    ['CURL/7.68.0', 'curl'],
    ['Wget/1.21.4', 'wget'],
    ['wget/1.20', 'wget'],
    ['', 'other'],
    ['curl', 'other'],
    ['Mozilla/5.0 curl/8.7.1', 'other'],
    [BROWSER_USER_AGENT, 'other'],
    ['python-requests/2.31.0', 'other'],
  ])('classifies %j as %s', (userAgent, expected) => {
    expect(installScriptClient(userAgent)).toBe(expected)
  })
})
