import type { VcsStatus } from '@shared/types/git'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it } from 'vitest'
import {
  effectiveChangeRequestAttention,
  formatAlternatives,
  providerSiteLabel,
  sourceControlCliInstallCommand,
} from '../change-request-attention'

const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)'
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'
const LINUX = 'Mozilla/5.0 (X11; Linux x86_64)'

describe('effectiveChangeRequestAttention', () => {
  it('prefers the remote CLI or account attention', () => {
    const status = fromPartial<VcsStatus>({
      sourceControlProvider: { id: 'github', host: 'github.com' },
      sourceControlAttention: null,
      changeRequestAttention: {
        kind: 'cli-missing',
        provider: 'github',
        host: 'github.com',
        cli: 'gh',
      },
    })
    expect(effectiveChangeRequestAttention(status)?.kind).toBe('cli-missing')
  })

  it('drops an offline provider question once the remote probe decided the provider', () => {
    const status = fromPartial<VcsStatus>({
      sourceControlProvider: { id: 'gitlab', host: 'git.corp.example' },
      sourceControlAttention: { kind: 'choose-provider', host: 'git.corp.example' },
      changeRequestAttention: null,
    })
    expect(effectiveChangeRequestAttention(status)).toBeNull()
  })

  it('keeps an offline declaration approval', () => {
    const status = fromPartial<VcsStatus>({
      sourceControlProvider: { id: 'gitlab', host: 'git.corp.example' },
      sourceControlAttention: {
        kind: 'approve-declaration',
        projectPath: '/repo',
        hosts: { 'git.corp.example': 'gitlab' },
      },
      changeRequestAttention: null,
    })
    expect(effectiveChangeRequestAttention(status)?.kind).toBe('approve-declaration')
  })
})

describe('sourceControlCliInstallCommand', () => {
  it('uses Homebrew on macOS and winget on Windows', () => {
    expect(sourceControlCliInstallCommand('gh', MAC)).toBe('brew install gh')
    expect(sourceControlCliInstallCommand('glab', MAC)).toBe('brew install glab')
    expect(sourceControlCliInstallCommand('gh', WINDOWS)).toBe('winget install --id GitHub.cli')
    expect(sourceControlCliInstallCommand('glab', WINDOWS)).toBe('winget install --id GLab.GLab')
  })

  it('leaves Linux to the install guide', () => {
    expect(sourceControlCliInstallCommand('gh', LINUX)).toBeNull()
  })
})

describe('providerSiteLabel', () => {
  it('names a provider the Host decided on any host', () => {
    expect(providerSiteLabel('github', 'https://ghe.corp.example/o/r', 'host')).toBe(
      'Open on GitHub',
    )
    expect(providerSiteLabel('gitlab', 'https://git.acme.io/o/r', 'host')).toBe('Open on GitLab')
    expect(
      providerSiteLabel('tanstack-source', 'https://src.corp.example/@o/r/pull/7', 'host'),
    ).toBe('Open on TanStack Source')
  })

  // Failed against the guess providerSiteLabel made from hostname.includes('gitlab').
  it('names a host with no provider by itself, and a public host by its provider', () => {
    expect(providerSiteLabel(null, 'https://gitlab.acme.io/o/r', 'host')).toBe(
      'Open on gitlab.acme.io',
    )
    expect(providerSiteLabel(null, 'https://github.acme.io/o/r', 'host')).toBe(
      'Open on github.acme.io',
    )
    expect(providerSiteLabel(null, 'https://gitlab.com/o/r', 'host')).toBe('Open on GitLab')
    expect(providerSiteLabel(null, 'https://source.tanstack.com/@o/r/pull/7', 'address')).toBe(
      'Open on TanStack Source',
    )
    expect(providerSiteLabel(null, 'not a url', 'host')).toBe('Open on provider')
  })
})

describe('formatAlternatives', () => {
  it('joins names for a sentence', () => {
    expect(formatAlternatives(['A'])).toBe('A')
    expect(formatAlternatives(['A', 'B'])).toBe('A or B')
    expect(formatAlternatives(['A', 'B', 'C'])).toBe('A, B or C')
  })
})
