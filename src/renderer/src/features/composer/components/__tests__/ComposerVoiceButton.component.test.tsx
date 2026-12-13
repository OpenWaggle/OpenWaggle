import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ComposerVoiceButton } from '../ComposerVoiceButton'

describe('ComposerVoiceButton', () => {
  // The toolbar's microphone was named by its tooltip alone.
  it('names the microphone with a label as well as a tooltip, in each mode', () => {
    const { rerender } = render(<ComposerVoiceButton mode="idle" onToggleVoice={vi.fn()} />)
    expect(screen.getByTitle('Start voice input')).toHaveAttribute(
      'aria-label',
      'Start voice input',
    )

    rerender(<ComposerVoiceButton mode="recording" onToggleVoice={vi.fn()} />)
    expect(screen.getByTitle('Stop voice input')).toHaveAttribute('aria-label', 'Stop voice input')
  })
})
