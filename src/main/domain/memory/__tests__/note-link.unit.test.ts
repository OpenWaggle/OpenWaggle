import { NOTE_OPEN_URL_MAX_LENGTH } from '@shared/constants/memory'
import { describe, expect, it, vi } from 'vitest'
import { noteLinkVerdict, openableNoteLinkHref } from '../note-link'

const DECLARED = ['obsidian']

describe('which note links open, and in what form (Q53 review)', () => {
  it('reads every link as `new URL` normalises it, and opens that', () => {
    expect(noteLinkVerdict('HTTPS://Vault.Example/a', [])).toEqual({
      kind: 'web',
      href: 'https://vault.example/a',
    })
    expect(noteLinkVerdict('OBSIDIAN://open?vault=Work', DECLARED)).toEqual({
      kind: 'declared',
      scheme: 'obsidian',
      href: 'obsidian://open?vault=Work',
    })
    expect(openableNoteLinkHref('Obsidian://open?vault=Work')).toBe('obsidian://open?vault=Work')
  })

  it.each([
    [' https://vault.example/a', 'leading space'],
    ['https://vault.example/a ', 'trailing space'],
    ['https://vault.example/a b', 'space inside'],
    ['https://vault.example/\na', 'newline'],
    ['obsidian://open?vault=Work\r', 'carriage return'],
    ['obsidian://open?vault=\tWork', 'tab'],
    ['obsidian://open?vault=Work\u0000', 'NUL'],
    ['obsidian://open?vault=Work\u007f', 'DEL'],
    ['java\nscript:alert(1)', 'a newline that a parser would strip'],
  ])('refuses %j (%s) rather than repairing it', (url) => {
    expect(noteLinkVerdict(url, DECLARED)).toMatchObject({ kind: 'refused' })
    expect(openableNoteLinkHref(url)).toBeNull()
  })

  it('refuses a link that carries a user name or password', () => {
    for (const url of [
      'https://user:pw@vault.example/a',
      'https://user@vault.example/a',
      'obsidian://user:pw@open?vault=Work',
    ]) {
      expect(noteLinkVerdict(url, DECLARED)).toMatchObject({
        kind: 'refused',
        reason: 'carries a user name or password',
      })
      expect(openableNoteLinkHref(url)).toBeNull()
    }
  })

  it(`refuses a link over ${NOTE_OPEN_URL_MAX_LENGTH} characters`, () => {
    const base = 'https://vault.example/'
    const atCap = `${base}${'a'.repeat(NOTE_OPEN_URL_MAX_LENGTH - base.length)}`

    expect(noteLinkVerdict(atCap, [])).toMatchObject({ kind: 'web' })
    expect(noteLinkVerdict(`${atCap}a`, [])).toEqual({
      kind: 'refused',
      scheme: 'https',
      reason: 'too long',
    })
    expect(openableNoteLinkHref(`${atCap}a`)).toBeNull()
  })

  // Review round 2 (P3-6): the scheme for the log comes from the first characters only.
  it('names the scheme of an over-long link without parsing it whole', () => {
    const long = 'x'.repeat(NOTE_OPEN_URL_MAX_LENGTH)
    const canParse = vi.spyOn(URL, 'canParse')

    expect(noteLinkVerdict(`OBSIDIAN://open?file=${long}`, DECLARED)).toEqual({
      kind: 'refused',
      scheme: 'obsidian',
      reason: 'too long',
    })
    expect(noteLinkVerdict(`${long}:not-a-scheme-start`, [])).toEqual({
      kind: 'refused',
      scheme: null,
      reason: 'too long',
    })
    expect(canParse).not.toHaveBeenCalled()
    canParse.mockRestore()
  })

  it('refuses a normalised link that grows past the cap', () => {
    const base = 'https://vault.example/'
    // Each é is percent-encoded into six characters.
    const grows = `${base}${'é'.repeat(NOTE_OPEN_URL_MAX_LENGTH / 2)}`

    expect(grows.length).toBeLessThanOrEqual(NOTE_OPEN_URL_MAX_LENGTH)
    expect(noteLinkVerdict(grows, [])).toMatchObject({ kind: 'refused', reason: 'too long' })
  })

  it('opens a declared scheme only when it is on the allow list', () => {
    expect(noteLinkVerdict('craft://open?id=1', ['craft'])).toMatchObject({ kind: 'refused' })
    expect(noteLinkVerdict('zotero://select/1', DECLARED)).toMatchObject({
      kind: 'refused',
      reason: 'not declared in the manifest',
    })
    // The window checks the list without the manifest.
    expect(openableNoteLinkHref('zotero://select/1')).toBe('zotero://select/1')
    expect(openableNoteLinkHref('craft://open?id=1')).toBeNull()
  })
})
