import { describe, expect, it } from 'vitest'
import {
  isIpAddressLiteral,
  isLocalNetworkAddress,
  isLocalNetworkHostname,
} from '../local-network-address'

describe('isLocalNetworkAddress for IPv4', () => {
  it.each([
    ['0.0.0.0', '0/8 start'],
    ['0.255.255.255', '0/8 end'],
    ['10.0.0.1', '10/8'],
    ['10.255.255.255', '10/8 end'],
    ['100.64.0.1', '100.64/10 start'],
    ['100.127.255.255', '100.64/10 end'],
    ['127.0.0.1', 'loopback'],
    ['127.255.255.254', '127/8 end'],
    ['169.254.169.254', 'link local'],
    ['172.16.0.1', '172.16/12 start'],
    ['172.31.255.255', '172.16/12 end'],
    ['192.168.1.1', '192.168/16'],
    ['198.18.0.1', '198.18/15 start'],
    ['198.19.255.255', '198.18/15 end'],
    ['224.0.0.1', '224/3 start'],
    ['239.255.255.250', 'multicast'],
    ['255.255.255.255', 'broadcast'],
  ])('refuses %s (%s)', (address) => {
    expect(isLocalNetworkAddress(address)).toBe(true)
  })

  it.each([
    '1.1.1.1',
    '8.8.8.8',
    '9.255.255.255',
    '11.0.0.0',
    '100.63.255.255',
    '100.128.0.0',
    '126.255.255.255',
    '128.0.0.1',
    '169.253.255.255',
    '169.255.0.0',
    '172.15.255.255',
    '172.32.0.0',
    '192.167.255.255',
    '192.169.0.0',
    '198.17.255.255',
    '198.20.0.0',
    '223.255.255.255',
    '93.184.216.34',
  ])('allows the public address %s', (address) => {
    expect(isLocalNetworkAddress(address)).toBe(false)
  })
})

describe('isLocalNetworkAddress for IPv6', () => {
  it.each([
    ['::', 'unspecified'],
    ['::1', 'loopback'],
    ['0:0:0:0:0:0:0:1', 'loopback, long form'],
    ['0000:0000:0000:0000:0000:0000:0000:0001', 'loopback, padded'],
    ['::2', '::/96'],
    ['::127.0.0.1', 'IPv4-compatible'],
    ['::8.8.8.8', 'IPv4-compatible, public IPv4'],
    ['fc00::1', 'unique local start'],
    ['fd12:3456:789a::1', 'unique local'],
    ['fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff', 'unique local end'],
    ['fe80::1', 'link local'],
    ['FE80::ABCD', 'link local, upper case'],
    ['febf::1', 'link local end'],
    ['fe80::1%en0', 'link local with a zone'],
    ['fec0::1', 'site local start'],
    ['feff:ffff::1', 'site local end'],
    ['fec0::1%en0', 'site local with a zone'],
    ['ff02::1', 'multicast'],
    ['ff00::', 'multicast start'],
    ['64:ff9b:1::1', 'local-use NAT64'],
    ['64:ff9b:1:ffff::1', 'local-use NAT64 end'],
    ['::ffff:0:127.0.0.1', 'IPv4-translated loopback'],
    ['::ffff:0:a00:1', 'IPv4-translated 10.0.0.1, hex'],
    ['::ffff:0:8.8.8.8', 'IPv4-translated, public IPv4'],
    ['0:0:0:0:ffff:0:0:1', 'IPv4-translated, long'],
    ['2001::1', 'Teredo'],
    ['2001:0:4136:e378:8000:63bf:3fff:fdd2', 'Teredo, long'],
  ])('refuses %s (%s)', (address) => {
    expect(isLocalNetworkAddress(address)).toBe(true)
  })

  it.each([
    '2606:4700:4700::1111',
    '2001:4860:4860::8888',
    '2001:db8::1',
    '2001:1::1',
    '2a00:1450:4001:81b::200e',
    'fbff::1',
    'ff::1',
    '::ffff:1:8.8.8.8',
    '64:ff9b:2::1',
    '64:ff9a::1',
    '1::',
  ])('allows the public address %s', (address) => {
    expect(isLocalNetworkAddress(address)).toBe(false)
  })

  it('accepts brackets around an IPv6 address', () => {
    expect(isLocalNetworkAddress('[::1]')).toBe(true)
    expect(isLocalNetworkAddress('[2606:4700:4700::1111]')).toBe(false)
  })
})

describe('isLocalNetworkAddress for IPv4 carried in IPv6', () => {
  it.each([
    ['::ffff:127.0.0.1', 'mapped, dotted'],
    ['::ffff:7f00:1', 'mapped, hex'],
    ['0:0:0:0:0:ffff:a00:1', 'mapped, long, 10.0.0.1'],
    ['::ffff:192.168.0.10', 'mapped private'],
    ['::ffff:169.254.169.254', 'mapped metadata address'],
    ['::ffff:0.0.0.0', 'mapped 0/8'],
    ['64:ff9b::127.0.0.1', 'NAT64 loopback'],
    ['64:ff9b::a00:1', 'NAT64 10.0.0.1, hex'],
    ['64:ff9b::c0a8:101', 'NAT64 192.168.1.1'],
    ['64:ff9b::ac10:1', 'NAT64 172.16.0.1'],
    ['2002:7f00:1::', '6to4 loopback'],
    ['2002:a00:1::1', '6to4 10.0.0.1'],
    ['2002:c0a8:101:1::1', '6to4 192.168.1.1'],
    ['2002:a9fe:a9fe::', '6to4 metadata address'],
  ])('refuses %s (%s)', (address) => {
    expect(isLocalNetworkAddress(address)).toBe(true)
  })

  it.each([
    ['::ffff:8.8.8.8', 'mapped public'],
    ['::ffff:808:808', 'mapped public, hex'],
    ['64:ff9b::8.8.8.8', 'NAT64 public'],
    ['64:ff9b::808:808', 'NAT64 public, hex'],
    ['2002:808:808::1', '6to4 public'],
    ['2002:5db8:d822::', '6to4 93.184.216.34'],
  ])('allows %s (%s)', (address) => {
    expect(isLocalNetworkAddress(address)).toBe(false)
  })
})

describe('isLocalNetworkAddress for text that is not an address', () => {
  it.each([
    '',
    'example.com',
    '1.2.3',
    '1.2.3.4.5',
    '256.1.1.1',
    '012.0.0.1',
    '0177.0.0.1',
    '1.2.3.-4',
    ':::',
    '1::2::3',
    'g::1',
  ])('refuses %j, since it is not known to be public', (text) => {
    expect(isLocalNetworkAddress(text)).toBe(true)
  })

  it.each(['1:2:3:4:5:6:7:8:9', '1:2:3:4:5:6:7', '12345::1', '::ffff:1.2.3'])(
    'refuses the malformed IPv6 %s',
    (text) => {
      expect(isLocalNetworkAddress(text)).toBe(true)
    },
  )
})

describe('isIpAddressLiteral', () => {
  it('knows IPv4 and IPv6 literals, bracketed or not', () => {
    expect(isIpAddressLiteral('8.8.8.8')).toBe(true)
    expect(isIpAddressLiteral('::1')).toBe(true)
    expect(isIpAddressLiteral('[2606:4700::1111]')).toBe(true)
    expect(isIpAddressLiteral('fe80::1%en0')).toBe(true)
  })

  it('knows a name or leading-zero IPv4 is not a decimal IP literal', () => {
    expect(isIpAddressLiteral('example.com')).toBe(false)
    expect(isIpAddressLiteral('1.2.3.4.example.com')).toBe(false)
    expect(isIpAddressLiteral('012.0.0.1')).toBe(false)
    expect(isIpAddressLiteral('')).toBe(false)
  })
})

describe('isLocalNetworkHostname', () => {
  it.each([
    'localhost',
    'LOCALHOST',
    'localhost.',
    'app.localhost',
    'a.b.localhost.',
    'printer.local',
    'MyMac.Local',
    'local',
    '127.0.0.1',
    '[::1]',
    '10.1.2.3',
    '',
  ])('refuses %j by its name', (hostname) => {
    expect(isLocalNetworkHostname(hostname)).toBe(true)
  })

  it.each([
    'example.com',
    'cdn.jsdelivr.net',
    'localhost.example.com',
    'notlocalhost',
    'mylocal',
    'local.example.com',
    'foo.locally',
    '8.8.8.8',
    '[2606:4700:4700::1111]',
  ])('leaves %j to its addresses', (hostname) => {
    expect(isLocalNetworkHostname(hostname)).toBe(false)
  })
})
