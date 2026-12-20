import { describe, expect, it } from 'vitest'
import { defaultVoiceLanguage } from '../voice-languages'

describe('defaultVoiceLanguage', () => {
  it.each([
    { system: ['de'], expected: 'de' },
    { system: ['de-DE', 'en-US'], expected: 'de' },
    { system: ['pt_BR'], expected: 'pt' },
    { system: ['zh-Hans-CN'], expected: 'zh' },
    { system: ['FR-ca'], expected: 'fr' },
    { system: ['haw-US'], expected: 'haw' },
    // A BCP 47 subtag Whisper names under another code.
    { system: ['nb-NO'], expected: 'no' },
    { system: ['fil-PH'], expected: 'tl' },
    { system: ['jv-ID'], expected: 'jw' },
    { system: ['iw-IL'], expected: 'he' },
    // Not a language Whisper supports: English, even when a later preference is supported.
    { system: ['ga-IE', 'de-DE'], expected: 'en' },
    { system: ['xx'], expected: 'en' },
    { system: [''], expected: 'en' },
    { system: [], expected: 'en' },
  ])('maps $system to $expected', ({ system, expected }) => {
    expect(defaultVoiceLanguage(system)).toBe(expected)
  })
})
