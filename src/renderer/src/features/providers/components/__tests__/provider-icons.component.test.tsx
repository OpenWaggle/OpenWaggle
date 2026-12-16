import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { GeminiIcon, getProviderIcon } from '../provider-icons'

function renderedIcon(provider: string) {
  const Icon = getProviderIcon(provider)
  return render(<Icon className="size-4" />).container
}

describe('provider icons', () => {
  it("shows the Gemini icon for Pi's Google AI Ultra plan", () => {
    expect(getProviderIcon('google-ai-ultra')).toBe(GeminiIcon)
    const icon = renderedIcon('google-ai-ultra')
    expect(icon.querySelector('svg')).not.toBeNull()
    expect(icon.querySelector('[data-provider-icon-fallback]')).toBeNull()
  })

  it('shows the fallback dot for a provider without an icon', () => {
    expect(
      renderedIcon('acme-gateway').querySelector('[data-provider-icon-fallback]'),
    ).not.toBeNull()
  })
})
