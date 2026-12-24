import { describe, expect, it } from 'vitest'
import { repositoryIdentityOf } from '../repository-identity'

const COMMON = '/work/app/.git'

function identityOfOrigin(url: string) {
  return repositoryIdentityOf([{ name: 'origin', url }], COMMON)
}

// The host of every scheme, SCP-like addresses included, as `sharedRemoteHost` reads it.
describe('the host of a Repository identity', () => {
  const FORMS = [
    (host: string) => `https://${host}/team/app.git`,
    (host: string) => `http://${host}:8080/team/app`,
    (host: string) => `ssh://git@${host}/team/app.git`,
    (host: string) => `git+ssh://${host}:2222/team/app`,
    (host: string) => `git://${host}/team/app`,
    (host: string) => `git@${host}:team/app.git`,
  ]

  // Each of these names another machine, or this one, on each Environment.
  it.each([
    'localhost',
    'LocalHost',
    'localhost.',
    'git.localhost',
    '127.0.0.1',
    '127.1',
    '127.255.0.9',
    '2130706433',
    '0x7f000001',
    '0177.0.0.1',
    '0.0.0.0',
    '[::1]',
    '[::]',
    '[::ffff:127.0.0.1]',
    '[::ffff:7f00:1]',
    '[::ffff:192.168.1.2]',
    'gitserver',
    'work',
    '10.0.0.5',
    '172.16.4.1',
    '192.168.1.10',
    '100.64.0.1',
    '169.254.1.1',
    '[fe80::1]',
    '[fd12:3456::1]',
    'nas.local',
    'git.internal',
    'box.lan',
    'box.localdomain',
    'nas.home.arpa',
    // RFC 6761 special-use names, and names in internal use that ICANN warns may collide.
    'git.test',
    'repo.invalid',
    'git.example',
    'box.corp',
    'nas.home',
    'git.intranet',
    'git.private',
    'git.mail',
    'GIT.TEST.',
    // Benchmarking, IETF protocol, multicast and reserved IPv4 ranges.
    '198.18.0.1',
    '198.19.255.255',
    '192.0.0.8',
    '224.0.0.1',
    '239.1.1.1',
    '240.0.0.1',
    '255.255.255.255',
    // Site-local and multicast IPv6, and every prefix that holds an IPv4 address.
    '[fec0::1]',
    '[ff02::1]',
    '[::cb00:7107]',
    '[::ffff:203.0.113.7]',
    '[::ffff:0:cb00:7107]',
    '[64:ff9b::cb00:7107]',
    '[64:ff9b:1::cb00:7107]',
    '[2001:0:cb00:7107::1]',
    '[2002:cb00:7107::1]',
    // Documentation ranges.
    '192.0.2.10',
    '198.51.100.10',
    '203.0.113.7',
    '[2001:db8::7]',
    '[3fff::7]',
    '[3fff:fff:ffff::1]',
    // The deprecated 6to4 relay anycast range and the IPv6 discard-only prefix.
    '192.88.99.1',
    '[100::1]',
    '[100::ffff:ffff:ffff:ffff]',
    // Wildcard DNS names that answer with the address they spell, loopback included.
    '127.0.0.1.nip.io',
    'app.sslip.io',
    'x.xip.io',
    'localtest.me',
    'git.lvh.me',
  ])('gives no remote identity on host %s', (host) => {
    for (const form of FORMS) {
      expect(identityOfOrigin(form(host))).toEqual({ kind: 'local', commonDirectory: COMMON })
    }
  })

  it.each([
    { host: 'git.example.com', key: 'git.example.com' },
    { host: 'example.org', key: 'example.org' },
    { host: 'example.net', key: 'example.net' },
    { host: 'test.example.com', key: 'test.example.com' },
    { host: '93.184.215.14', key: '93.184.215.14' },
    { host: '100.128.0.1', key: '100.128.0.1' },
    { host: '[2606:4700::7]', key: '[2606:4700::7]' },
    { host: 'nip.io.example.com', key: 'nip.io.example.com' },
    { host: '198.20.0.1', key: '198.20.0.1' },
    { host: '192.0.1.1', key: '192.0.1.1' },
    { host: '223.255.255.1', key: '223.255.255.1' },
    { host: '[2003::1]', key: '[2003::1]' },
    { host: '[3fff:1000::1]', key: '[3fff:1000::1]' },
    { host: 'xn--bcher-kva.example.com', key: 'xn--bcher-kva.example.com' },
    { host: 'GIT.Example.COM.', key: 'git.example.com' },
  ])('keeps a remote identity on host $host', ({ host, key }) => {
    const keys = FORMS.map((form) => identityOfOrigin(form(host)))
    expect(keys[0]).toEqual({ kind: 'remote', remote: `http:${key}/team/app.git` })
    expect(keys[2]).toEqual({ kind: 'remote', remote: `ssh:${key}/team/app.git` })
    expect(keys[3]).toEqual({ kind: 'remote', remote: `ssh:${key}:2222/team/app` })
  })
})
