import { describe, expect, it } from 'vitest'
import { classifyErrorMessage } from '../error-classifier'

describe('classifyErrorMessage', () => {
  describe('context-overflow', () => {
    it.each([
      ['prompt is too long', 'Anthropic prompt too long'],
      ['prompt_too_long', 'Anthropic error code'],
      ['maximum context length exceeded', 'OpenAI context length'],
      ['context_length_exceeded', 'OpenAI error code'],
      ['exceeds the maximum number of tokens', 'Anthropic token limit'],
      ['exceeds the maximum token limit', 'Gemini token limit'],
      ['Request context has too many tokens', 'Generic context too many tokens'],
    ])('classifies "%s" as context-overflow (%s)', (message) => {
      const result = classifyErrorMessage(message)
      expect(result.code).toBe('context-overflow')
      expect(result.retryable).toBe(true)
    })

    it('does not classify rate-limited "too many tokens" as context-overflow', () => {
      const result = classifyErrorMessage('429 rate limit: too many tokens per minute')
      expect(result.code).toBe('rate-limited')
    })

    it('does not classify generic "tokens" 400 error as context-overflow', () => {
      const result = classifyErrorMessage('400 Invalid request: field tokens validation failed')
      expect(result.code).toBe('unknown')
    })
  })

  describe('existing classifications still work', () => {
    it('classifies 401 as api-key-invalid', () => {
      expect(classifyErrorMessage('401 Unauthorized').code).toBe('api-key-invalid')
    })

    it('classifies 429 as rate-limited', () => {
      expect(classifyErrorMessage('429 Too Many Requests').code).toBe('rate-limited')
    })

    it('classifies credit errors correctly', () => {
      expect(classifyErrorMessage('Your credit balance is too low').code).toBe(
        'insufficient-credits',
      )
    })

    it('keeps the HTTP status and error type of a JSON provider error for classification', () => {
      const openRouter402 =
        '402 {"type":"error","error":{"type":"billing_error","message":"This request requires more credits, or fewer max_tokens. You requested up to 64000 tokens, but can only afford 45715."}}'
      const result = classifyErrorMessage(openRouter402)
      expect(result.code).toBe('insufficient-credits')
      expect(result.message).toMatch(/^This request requires more credits/)
    })

    it('classifies unknown errors as unknown', () => {
      expect(classifyErrorMessage('Something completely unexpected').code).toBe('unknown')
    })
  })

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

  describe('runtime package manager errors', () => {
    it('classifies Pi npm startup failures as runtime-package-manager-unavailable', () => {
      const result = classifyErrorMessage('Failed to run npm root -g: undefined')

      expect(result.code).toBe('runtime-package-manager-unavailable')
      expect(result.retryable).toBe(false)
    })
  })

  describe('worktree-preparation-mismatch', () => {
    it.each([
      [
        'a project path that names billing',
        'This worktree no longer matches its saved preparation: /Users/me/billing-service/.openwaggle/worktrees/billing-service/1a2b-a500f is a different folder from the one that was prepared. If the original folder still exists somewhere else, put it back. Prepared: inode 2, created 2026-10-20 08:52:31 UTC; found: inode 4, created 2026-10-21 06:17:40 UTC.',
      ],
      [
        'a worktree that cannot be read, under a billing folder',
        'This worktree cannot be checked against its saved preparation: /Users/me/.openwaggle/worktrees/billing-service/0e1c-a500f could not be read (EACCES: permission denied). Check that you can open this folder and the folders above it, then try again.',
      ],
      [
        'a worktree that was never recorded, under a rate-limit folder',
        'This worktree cannot be checked against its saved preparation: the preparation has no record of the folder /work/rate-limit 429/wt. To continue, delete that folder.',
      ],
    ])('shows the whole message for %s and does not offer Retry', (_case, message) => {
      const info = classifyErrorMessage(`Error: ${message}`)

      expect(info.code).toBe('worktree-preparation-mismatch')
      expect(info.userMessage).toBe(message)
      expect(info.retryable).toBe(false)
    })
  })

  describe('connection-corrupted', () => {
    // The exact text of #442 and #504 (Electron 43), and what Electron 45 and Node's OpenSSL 3
    // produce when a proxy flips one byte of a TLS record mid-response.
    it.each([
      [
        '1219772222304:error:1e000065:Cipher functions:OPENSSL_internal:BAD_DECRYPT:../../third_party/boringssl/src/crypto/fipsmodule/cipher/e_aes.cc.inc:861:\n',
        'BoringSSL in Electron 43 (#504)',
      ],
      [
        '1202591829504:error:1e000065:Cipher functions:OPENSSL_internal:BAD_DECRYPT:../../third_party/boringssl/src/crypto/fipsmodule/cipher/e_aes.cc.inc:862:\n',
        'BoringSSL in Electron 45',
      ],
      [
        'C0A1EDED01000000:error:0A000119:SSL routines:tls_get_more_records:decryption failed or bad record mac:../deps/openssl/openssl/ssl/record/methods/tls_common.c:874:\n',
        'OpenSSL 3 in Node',
      ],
    ])(
      'classifies a TLS record that failed its integrity check as retryable (%s, %s)',
      (message) => {
        const info = classifyErrorMessage(message)

        expect(info.code).toBe('connection-corrupted')
        expect(info.retryable).toBe(true)
        expect(info.userMessage).not.toBe('Something went wrong')
        expect(info.suggestion).toMatch(/try again/i)
      },
    )

    it('leaves a local decryption with the wrong key alone', () => {
      // node:crypto with a wrong key has no error-queue prefix: that is not a network failure.
      expect(
        classifyErrorMessage('error:1e000065:Cipher functions:OPENSSL_internal:BAD_DECRYPT').code,
      ).toBe('unknown')
    })
  })

  describe('pi-session-file-deleted', () => {
    it('shows the whole message for a Session whose Pi file was deleted, even with a path that looks like another error', () => {
      const message =
        "This Session's Pi session file was deleted outside OpenWaggle (/home/me/401-unauthorized/s.jsonl), so its history is gone and it cannot be continued. Restore the file to continue it. The Session stays, to read, because fork abc still depends on it."

      const info = classifyErrorMessage(`Error: ${message}`)

      expect(info.code).toBe('pi-session-file-deleted')
      expect(info.userMessage).toBe(message)
      expect(info.retryable).toBe(false)
    })
  })

  /*
   * #584: Sign in with ChatGPT refuses a model outside its Codex catalog with a 400 whose JSON
   * carries the reason as codes. Classified unknown, it never paused the refused Title model.
   */
  describe('model-not-found', () => {
    const CODEX_REFUSAL =
      'OpenAI API error (400): {"type":"invalid_request_error","code":"model_not_found","message":"The \'gpt-4o-mini\' model is not supported when using Codex with a ChatGPT account.","subreason":"model_not_in_accessible_catalog"}'

    it('classifies a model outside the account catalog, keeping the provider message', () => {
      const result = classifyErrorMessage(CODEX_REFUSAL)
      expect(result.code).toBe('model-not-found')
      expect(result.message).toBe(
        "The 'gpt-4o-mini' model is not supported when using Codex with a ChatGPT account.",
      )
    })

    it.each([
      ['{"error":{"code":"model_not_found","message":"Unavailable."}}', 'error code'],
      ['{"message":"Unavailable.","subreason":"model_not_in_accessible_catalog"}', 'subreason'],
      ['400 {"error":{"code":400,"message":"model_not_found"}}', 'numeric code'],
      ["The 'gpt-x' model is not supported for this account.", 'wording'],
      ['The model gpt-5.1 is not supported with this sign-in.', 'wording with a dotted id'],
      ['Model not found: eu.anthropic.claude-haiku', 'existing wording'],
    ])('classifies "%s" (%s)', (message) => {
      expect(classifyErrorMessage(message).code).toBe('model-not-found')
    })

    it.each([
      ['Pick a model. Streaming is not supported here.', 'a later sentence'],
      ["The model's temperature is not supported.", 'a parameter of the model'],
      ["model gpt-5: 'reasoning_effort xhigh' is not supported", 'a parameter after the id'],
    ])('does not read "%s" (%s) as a refused model', (message) => {
      expect(classifyErrorMessage(message).code).toBe('unknown')
    })

    it('keeps a numeric error code from hiding the provider message', () => {
      const result = classifyErrorMessage(
        '{"error":{"code":429,"message":"Too many requests","status":"RESOURCE_EXHAUSTED"}}',
      )
      expect(result.message).toBe('Too many requests')
    })
  })
})
