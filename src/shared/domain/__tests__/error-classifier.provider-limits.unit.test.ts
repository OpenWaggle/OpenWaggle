import { describe, expect, it } from 'vitest'
import { classifyErrorMessage } from '../error-classifier'

describe('classifyErrorMessage', () => {
  // #633: a ChatGPT subscription usage limit read as an invalid API key, because the auth rule
  // matched "use an API key instead" in the recovery hint before any limit rule ran.
  describe('provider limits', () => {
    it.each([
      [
        'The ChatGPT user has reached their Subscription Sharing usage limit. Ask the user to try again after their usage limit resets or use an API key instead.',
        'usage-limit-reached',
        'the ChatGPT Subscription Sharing limit of #633',
      ],
      [
        'OpenAI API error (429): {"message":"The ChatGPT user has reached their Subscription Sharing usage limit. Ask the user to try again after their usage limit resets or use an API key instead.","type":"usage_limit","param":null,"code":"subscription_sharing_usage_limit_exceeded"}\nCheck your ChatGPT usage: https://chatgpt.com/settings/usage',
        'usage-limit-reached',
        'the same limit as Pi formats it, with its usage link',
      ],
      [
        'You have hit your ChatGPT usage limit (plus plan). Try again in ~33 min.',
        'usage-limit-reached',
        "Pi's Codex usage limit",
      ],
      [
        '{"error":{"code":"subscription_sharing_workplace_individual_usage_limit_exceeded","message":"Limit set by your workspace admin"}}',
        'usage-limit-reached',
        'a ChatGPT Business workspace limit, by its code alone',
      ],
      [
        '429 {"error":{"type":"usage_limit_reached","message":"Request failed","plan_type":"pro"}}',
        'usage-limit-reached',
        'the Codex usage_limit_reached code',
      ],
      [
        '{"error":{"code":"usage_not_included","message":"Request failed"}}',
        'usage-limit-reached',
        'the Codex usage_not_included code',
      ],
      [
        '429 {"type":"error","error":{"type":"GoUsageLimitError","message":"Monthly usage limit reached. Enable available balance usage to continue."}}',
        'usage-limit-reached',
        'an OpenCode Go limit, whose code wins over its balance hint',
      ],
      [
        '429 {"type":"error","error":{"type":"FreeUsageLimitError","message":"Request failed"}}',
        'usage-limit-reached',
        'an OpenCode free-tier limit',
      ],
      [
        '429 {"error":{"code":"1308","message":"Request failed, try later"}}',
        'usage-limit-reached',
        'Z.ai code 1308',
      ],
      [
        "429 You've reached your monthly Google AI Ultra allowance in third-party apps. Learn more: https://ai.dev/connect",
        'usage-limit-reached',
        "Google AI Ultra's own allowance text",
      ],
      [
        '429 Rate limit exceeded. Monthly Google AI Ultra allowance reached (resets in 3d 2h). Use a Gemini API key until then. Learn more: https://ai.dev/connect',
        'usage-limit-reached',
        "Pi's Google AI Ultra allowance hint, which names an API key and a rate limit",
      ],
      [
        'Your weekly limit for this plan is used up. It resets on Monday.',
        'usage-limit-reached',
        'a weekly plan limit',
      ],
      [
        '429 {"error":{"code":429,"message":"Quota exceeded. Please check your plan and billing details.","status":"RESOURCE_EXHAUSTED"}}',
        'insufficient-credits',
        'Gemini RESOURCE_EXHAUSTED that names billing',
      ],
      [
        '429 {"error":{"message":"You exceeded your current quota, please check your plan and billing details.","type":"insufficient_quota","code":"insufficient_quota"}}',
        'insufficient-credits',
        'OpenAI insufficient_quota, which also names a plan',
      ],
      [
        'Your API key has reached its spending cap for this month. Raise it to continue.',
        'insufficient-credits',
        'a spending cap that names an API key',
      ],
      [
        'Insufficient balance. Top up your account to continue.',
        'insufficient-credits',
        'a balance',
      ],
      ['Request failed: out of budget', 'insufficient-credits', 'a gateway budget'],
      [
        '429 {"type":"error","error":{"type":"rate_limit_error","message":"This request would exceed your account\'s rate limit. Please try again later."}}',
        'rate-limited',
        "Anthropic's account rate limit",
      ],
      [
        '429 Too many requests. Slow down, or use an API key with a higher tier.',
        'rate-limited',
        'a rate limit that names an API key',
      ],
      [
        'Monthly usage limit reached. Enable available balance usage in your OpenCode Go settings to continue.',
        'usage-limit-reached',
        'a used-up plan that names a balance only as the way out',
      ],
      [
        'Thinking budget exceeds the maximum token limit for this model',
        'context-overflow',
        'a thinking budget, which is no money',
      ],
      [
        '401 Unauthorized (request id req_01Xk429aBc)',
        'api-key-invalid',
        'a 429 inside a request id, which is no status',
      ],
      [
        '403 Forbidden: invalid credentials, trace 7f429e1',
        'api-key-invalid',
        'a 429 inside a trace id, which is no status',
      ],
      [
        'Error: 401 invalid. Rate limit docs: use an API key',
        'api-key-invalid',
        'an auth failure that names rate limits',
      ],
      ['status:503 upstream unavailable', 'provider-down', 'a standalone 503'],
      ['Error code: 529 - overloaded', 'provider-down', 'a standalone 529'],
      ['upstream answered in 503ms', 'unknown', 'a 503 glued to a unit, which is no status'],
    ])('classifies %s as %s (%s)', (message, code) => {
      expect(classifyErrorMessage(message).code).toBe(code)
    })

    it.each([
      ['Incorrect API key provided: sk-abc. You can find your API key at platform.openai.com.'],
      ['401 {"error":{"message":"Invalid API key","type":"invalid_request_error"}}'],
      ['403 Forbidden: this API key cannot use this project'],
    ])('still reads an API key rejection as api-key-invalid: %s', (message) => {
      expect(classifyErrorMessage(message).code).toBe('api-key-invalid')
    })

    it.each([
      [
        'Your Google account does not have an eligible Google AI Ultra plan. Upgrade at https://one.google.com, or use a Gemini API key.',
      ],
      ['This model is unavailable in your region. Use your own API key to continue.'],
    ])('does not read advice to use an API key as an invalid key: %s', (message) => {
      expect(classifyErrorMessage(message).code).not.toBe('api-key-invalid')
    })

    it('shows the headline, the reset advice and the provider text for a usage limit', () => {
      const info = classifyErrorMessage(
        'You have hit your ChatGPT usage limit (plus plan). Try again in ~33 min.',
      )

      expect(info).toMatchObject({
        userMessage: 'Usage limit reached',
        suggestion:
          "Your plan's usage limit with this provider is used up. Wait for it to reset, or choose another connection or model.",
        providerMessage: 'You have hit your ChatGPT usage limit (plus plan). Try again in ~33 min.',
        retryable: false,
      })
    })

    it('shows no provider text that only repeats the headline', () => {
      expect(classifyErrorMessage('Usage limit reached')).toMatchObject({
        code: 'usage-limit-reached',
        userMessage: 'Usage limit reached',
      })
      expect(classifyErrorMessage('Usage limit reached').providerMessage).toBeUndefined()
    })

    it('shows the provider text without the JSON Pi wraps it in, keeping its usage link', () => {
      const info = classifyErrorMessage(
        'OpenAI API error (429): {"message":"The ChatGPT user has reached their Subscription Sharing usage limit.","code":"subscription_sharing_usage_limit_exceeded"}\nCheck your ChatGPT usage: https://chatgpt.com/settings/usage',
      )

      expect(info.providerMessage).toBe(
        'The ChatGPT user has reached their Subscription Sharing usage limit.\nCheck your ChatGPT usage: https://chatgpt.com/settings/usage',
      )
    })
  })
})
