import { isTerminalProviderErrorMessage } from '@earendil-works/pi-ai'
import { classifyErrorMessage } from '@shared/types/errors'
import { describe, expect, it } from 'vitest'

/**
 * Pi stops retrying a provider limit that will not clear in seconds. OpenWaggle must not then
 * show it as a rate limit (Retry), an invalid API key, or "Something went wrong" (#633). One
 * message per pattern of Pi's NON_RETRYABLE_PROVIDER_LIMIT_ERROR_PATTERN, worded as the
 * provider or Pi sends it, with the exact kind OpenWaggle shows for it.
 */
const PI_TERMINAL_LIMITS = [
  [
    '429 {"type":"error","error":{"type":"GoUsageLimitError","message":"Request failed"}}',
    'usage-limit-reached',
  ],
  [
    '429 {"type":"error","error":{"type":"FreeUsageLimitError","message":"Request failed"}}',
    'usage-limit-reached',
  ],
  [
    'Monthly usage limit reached. Enable available balance usage in your OpenCode Go settings to continue.',
    'usage-limit-reached',
  ],
  ['Your available balance is too low for this request.', 'insufficient-credits'],
  [
    '429 {"error":{"message":"You exceeded your current quota, please check your plan and billing details.","type":"insufficient_quota","code":"insufficient_quota"}}',
    'insufficient-credits',
  ],
  ['Request failed: out of budget', 'insufficient-credits'],
  ['Quota exceeded for quota metric generate_content_requests', 'usage-limit-reached'],
  [
    '429 {"error":{"code":429,"message":"Quota exceeded. Check your billing account.","status":"RESOURCE_EXHAUSTED"}}',
    'insufficient-credits',
  ],
  [
    'OpenAI API error (429): {"message":"The ChatGPT user has reached their Subscription Sharing usage limit. Ask the user to try again after their usage limit resets or use an API key instead.","type":"usage_limit","param":null,"code":"subscription_sharing_usage_limit_exceeded"}\nCheck your ChatGPT usage: https://chatgpt.com/settings/usage',
    'usage-limit-reached',
  ],
  [
    'OpenAI API error (429): {"message":"Request failed","code":"subscription_sharing_workplace_individual_usage_limit_exceeded"}\nYou\'ve reached your ChatGPT workspace\'s usage limit. Ask your workspace admin to increase it at admin.openai.com → Workspace → Usage limits.',
    'usage-limit-reached',
  ],
  [
    '429 {"error":{"code":"1308","message":"Usage limit reached for 5 hour. Your limit will reset at 2026-12-16 06:00:00"}}',
    'usage-limit-reached',
  ],
  [
    "429 You've reached your monthly Google AI Ultra allowance in third-party apps. Resets in 3d 2h. Learn more: https://ai.dev/connect",
    'usage-limit-reached',
  ],
  [
    '429 Rate limit exceeded. Monthly Google AI Ultra allowance reached (resets in 3d 2h). Use a Gemini API key until then. Learn more: https://ai.dev/connect',
    'usage-limit-reached',
  ],
  [
    '429 Rate limit exceeded (limit: 0 requests per day) gemini-3-pro is not available on the Google AI Ultra plan. Choose another model.',
    'model-not-found',
  ],
] as const

describe('provider limits Pi stops retrying', () => {
  it.each(PI_TERMINAL_LIMITS)('Pi treats it as terminal: %s', (message) => {
    expect(isTerminalProviderErrorMessage(message)).toBe(true)
  })

  it.each(PI_TERMINAL_LIMITS)('classifies %s as %s', (message, code) => {
    expect(classifyErrorMessage(message).code).toBe(code)
  })
})
