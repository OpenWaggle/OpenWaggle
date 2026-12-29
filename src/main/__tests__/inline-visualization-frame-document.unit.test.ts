import { describe, expect, it } from 'vitest'
import {
  protocolFrameOrigins,
  visualizationContentSecurityPolicyFor,
  visualizationDocument,
  visualizationDocumentContentLineOffset,
  visualizationDocumentHeaders,
} from '../inline-visualization-frame-document'

/**
 * The frame document is built without Electron, so the Host's Visualization check serves the same
 * document the transcript frame loads (ADR 0111).
 */

const ORIGINS = protocolFrameOrigins('frame-1234')
const OPTIONS = { lucideDigest: 'digest' } as const

describe('the platform-neutral frame document', () => {
  it('holds the fragment between the host runtime and the closing of the page', () => {
    const document = visualizationDocument(ORIGINS, '<div id="a">hi</div>', false, OPTIONS)

    expect(document).toContain('<div id="a">hi</div>')
    expect(document).toContain(ORIGINS.assets)
  })

  it('has the fragment on the line its offset says, so an error line maps back to the file', () => {
    const fragment = ['<div id="a">', '  one', '  two', '</div>'].join('\n')
    const lines = visualizationDocument(ORIGINS, fragment, false, OPTIONS).split('\n')
    const offset = visualizationDocumentContentLineOffset()

    // The fragment starts the line after the document's own, after its <body>.
    expect(lines[offset]).toMatch(/<body><div id="a">$/u)
    expect(lines[offset + 2]).toBe('  two')
  })

  it('keeps the same offset whatever the fragment is', () => {
    const first = visualizationDocument(ORIGINS, 'a', false, OPTIONS).split('\n')
    const second = visualizationDocument(ORIGINS, 'a\nb\nc', true, OPTIONS).split('\n')
    const offset = visualizationDocumentContentLineOffset()

    expect(first[offset]).toMatch(/<body>a/u)
    expect(second[offset]).toMatch(/<body>a$/u)
  })

  it('names the host asset sources it is given in the content policy', () => {
    const policy = visualizationContentSecurityPolicyFor('https://assets.example.invalid')

    expect(policy).toContain('https://assets.example.invalid')
    expect(policy).toContain("default-src 'none'")
    expect(visualizationDocumentHeaders(policy)['content-security-policy']).toBe(policy)
  })
})
