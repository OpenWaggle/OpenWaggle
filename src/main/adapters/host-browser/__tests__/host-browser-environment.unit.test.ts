import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  hostBrowserEnvironment,
  hostBrowserInstallerEnvironment,
} from '../host-browser-environment'

afterEach(() => {
  vi.unstubAllEnvs()
})

describe("the Host browser children's environment", () => {
  // Review round 2 of #663: behind a proxy that inspects TLS, the download failed with an
  // untrusted certificate, since the installer never got the certificates the Host was given.
  it('gives the installer the certificates the Host trusts, and no secret', () => {
    vi.stubEnv('NODE_EXTRA_CA_CERTS', '/etc/ssl/corporate-ca.pem')
    vi.stubEnv('SSL_CERT_FILE', '/etc/ssl/bundle.pem')
    vi.stubEnv('OPENAI_API_KEY', 'sk-secret')

    const installer = hostBrowserInstallerEnvironment()

    expect(installer.NODE_EXTRA_CA_CERTS).toBe('/etc/ssl/corporate-ca.pem')
    expect(installer.SSL_CERT_FILE).toBe('/etc/ssl/bundle.pem')
    expect(Object.values(installer)).not.toContain('sk-secret')
    expect(Object.values(hostBrowserEnvironment())).not.toContain('sk-secret')
  })
})
